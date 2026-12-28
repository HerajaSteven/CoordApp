import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { MMKV } from 'react-native-mmkv';
import { create } from 'zustand';
import {
  boundaryApi,
  categoriesApi,
  clustersApi,
  farmsApi,
  harvestApi,
  mapApi,
  sitesApi,
  unitsApi,
  uploadsApi,
  verificationApi,
  visitsApi,
} from '@/services/api';
import { cacheStoredPhotos } from '@/features/camera/platformFile';
import { useAuthStore } from '@/store/auth.store';
import { useOfflineStore } from '@/store/offline.store';
import { forgetFarmsExcept, saveForOffline } from '@/store/queryCache';
import type { FarmForOffline, FarmRegistration, UploadedPhoto } from '@/types';

/**
 * Keeps a copy of the coordinator's farms on the phone.
 *
 * It remembers, farm by farm, what has been saved and when, so a download
 * cut off at the fortieth farm carries on at the forty-first, today or
 * tomorrow. It used to start again from the first farm, and a single farm
 * the server could not answer for meant it never finished.
 */

const LISTS_FOR_MS = 30 * 60 * 1000;
const FARM_FOR_MS = 6 * 60 * 60 * 1000;
const RETRY_FARM_MS = 5 * 60 * 1000;
const AT_ONCE = 4;
/**
 * The most farms kept in full. An administrator is assigned every farm there
 * is; the unfinished ones come first, and any farm they open is kept too.
 */
export const MOST_FARMS = 300;

interface Copy {
  listsAt: number;
  /** The farms and clusters that are kept, the ones still to verify first. */
  farms: string[];
  clusters: string[];
  /** All the farms assigned, which can be more than are kept. */
  assigned: number;
  savedAt: Record<string, number>;
  /** What the farm list said about each farm when it was saved. */
  seen: Record<string, string>;
}

const storage = new MMKV({ id: 'offline-copy' });
const EMPTY: Copy = { listsAt: 0, farms: [], clusters: [], assigned: 0, savedAt: {}, seen: {} };

interface OfflineCopyState {
  owner: string | null;
  copy: Copy;
  downloading: boolean;
}

export const useOfflineCopy = create<OfflineCopyState>(() => ({ owner: null, copy: EMPTY, downloading: false }));

function load(owner: string | null): Copy {
  if (owner === null) return EMPTY;
  try {
    return { ...EMPTY, ...JSON.parse(storage.getString(owner) ?? '{}') as Partial<Copy> };
  } catch {
    return EMPTY;
  }
}

/** The copy belonging to whoever is signed in, loaded when that changes. */
function current(): Copy {
  const owner = useAuthStore.getState().coordinator?.coordinatorId ?? null;
  if (useOfflineCopy.getState().owner !== owner) useOfflineCopy.setState({ owner, copy: load(owner) });
  return useOfflineCopy.getState().copy;
}

function update(change: Partial<Copy>): void {
  const copy = { ...current(), ...change };
  const { owner } = useOfflineCopy.getState();
  if (owner === null) return;
  storage.set(owner, JSON.stringify(copy));
  useOfflineCopy.setState({ copy });
}

const retryAt = new Map<string, number>();

function due(copy: Copy, now = Date.now()): { farms: string[]; clusters: string[] } {
  const stale = (id: string) => now - (copy.savedAt[id] ?? 0) > FARM_FOR_MS && (retryAt.get(id) ?? 0) <= now;
  return { farms: copy.farms.filter(stale), clusters: copy.clusters.filter(stale) };
}

export function needsDownload(): boolean {
  const copy = current();
  if (Date.now() - copy.listsAt > LISTS_FOR_MS) return true;
  const waiting = due(copy);
  return waiting.farms.length + waiting.clusters.length > 0;
}

/** Asks for these again at the next download, because the server's copy has changed. */
export function downloadAgain(ids: readonly string[] | 'everything'): void {
  const copy = current();
  retryAt.clear();
  if (ids === 'everything') {
    update({ listsAt: 0, savedAt: Object.fromEntries(Object.keys(copy.savedAt).map((id) => [id, 1])) });
    return;
  }
  const savedAt = { ...copy.savedAt };
  /* 1, not removed: it is out of date, and still there to work from. */
  for (const id of ids) if (savedAt[id]) savedAt[id] = 1;
  update({ listsAt: 0, savedAt });
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

/** Nothing further will succeed right now: no network, no sign-in, or asked to slow down. */
function stopsTheRound(error: unknown): boolean {
  const status = statusOf(error);
  return status === undefined || status === 401 || status === 429;
}

class Interrupted extends Error {}

const answer = (data: unknown) => ({ data: { data }, status: 200 });

let running: Promise<boolean> | null = null;

/** Downloads whatever is missing or out of date. True once nothing is. */
export function downloadForOffline(client: QueryClient): Promise<boolean> {
  running ??= round(client).finally(() => {
    running = null;
    useOfflineCopy.setState({ downloading: false });
  });
  return running;
}

async function round(client: QueryClient): Promise<boolean> {
  const owner = useAuthStore.getState().coordinator?.coordinatorId ?? null;
  if (owner === null || !needsDownload()) return true;
  useOfflineCopy.setState({ downloading: true });

  /* Somebody else signing in midway must not be given these farms. */
  const stillTheirs = () => {
    if (useAuthStore.getState().coordinator?.coordinatorId !== owner) throw new Interrupted();
  };
  const photos: UploadedPhoto[] = [];

  try {
    if (Date.now() - current().listsAt > LISTS_FOR_MS) await downloadLists(client, stillTheirs);

    const waiting = due(current());
    await each(waiting.farms, async (appId) => {
      const startedAt = Date.now();
      const farm = await attempt(appId, () => farmForOffline(appId));
      stillTheirs();
      if (!farm) return;
      saveFarm(client, appId, farm, startedAt);
      if (farm.profile.computed.verificationStatus !== 'approved') photos.push(...farm.evidence, ...farm.profile.photos);
      update({ savedAt: { ...current().savedAt, [appId]: startedAt } });
    });
    await each(waiting.clusters, async (clusterId) => {
      const startedAt = Date.now();
      const saved = await attempt(clusterId, () => Promise.all([
        clustersApi.get(clusterId),
        verificationApi.get(clusterId),
      ]));
      stillTheirs();
      if (!saved) return;
      saveForOffline(client, ['cluster', clusterId], answer(saved[0].data.data), startedAt);
      saveForOffline(client, ['verification-record', clusterId, undefined, undefined], answer(saved[1].data.data), startedAt);
      update({ savedAt: { ...current().savedAt, [clusterId]: startedAt } });
    });
  } catch (error) {
    if (!(error instanceof Interrupted)) console.warn('The offline download stopped. It carries on from here next time.', error);
    return false;
  } finally {
    void cacheStoredPhotos(photos);
  }

  return !needsDownload();
}

async function each<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const left = [...items];
  let stopped = false;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, left.length) }, async () => {
    for (let item = left.shift(); item !== undefined && !stopped; item = left.shift()) {
      try {
        await work(item);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  }));
}

/** Null when this one farm could not be read. The others go on. */
async function attempt<T>(id: string, read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (stopsTheRound(error)) {
      /* Too slow for this connection: the next round starts with another farm. */
      if ((error as { code?: string }).code === 'ECONNABORTED') retryAt.set(id, Date.now() + RETRY_FARM_MS);
      throw error;
    }
    const status = statusOf(error);
    if (status === 403 || status === 404) {
      /* Not theirs, or no longer there. Asking again will not change it. */
      update({ savedAt: { ...current().savedAt, [id]: Date.now() } });
    } else {
      retryAt.set(id, Date.now() + RETRY_FARM_MS);
    }
    console.warn(`${id} could not be saved for offline use.`, error);
    return null;
  }
}

async function downloadLists(client: QueryClient, stillTheirs: () => void): Promise<void> {
  const startedAt = Date.now();
  const lists: Array<[QueryKey, () => Promise<{ data: { data: unknown } }>]> = [
    [['farms'], () => farmsApi.allPages({ limit: 100 })],
    [['clusters'], () => clustersApi.list()],
    [['categories'], () => categoriesApi.list()],
    [['map-config'], () => mapApi.config()],
    [['harvest', 'drivers'], () => harvestApi.drivers()],
    [['harvest', 'collectable-farms'], () => harvestApi.collectableFarms()],
    [['harvest', 'thresholds'], () => harvestApi.thresholds()],
  ];
  const results = await Promise.allSettled(lists.map(([, read]) => read()));
  stillTheirs();

  results.forEach((result, i) => {
    const queryKey = lists[i]![0];
    if (result.status === 'fulfilled') saveForOffline(client, queryKey, answer(result.value.data.data), startedAt);
    else console.warn(`${queryKey.join(' ')} could not be saved for offline use.`, result.reason);
  });

  const [farmList, clusterList] = results;
  const cutOff = results.find((result) => result.status === 'rejected' && stopsTheRound(result.reason));
  if (farmList?.status !== 'fulfilled') throw (farmList as PromiseRejectedResult).reason;

  const assigned = (farmList.value.data.data as { items: FarmRegistration[] }).items;
  const kept = [...assigned]
    .sort((a, b) => Number(a.status === 'verified') - Number(b.status === 'verified'))
    .slice(0, MOST_FARMS);
  const copy = current();
  const clusters = clusterList?.status === 'fulfilled'
    ? (clusterList.value.data.data as { clusters: Array<{ clusterId: string }> }).clusters.map((c) => c.clusterId)
    : copy.clusters;

  /* A farm whose entry in the list changed is read again, whenever it was last saved. */
  const seen = Object.fromEntries(kept.map((farm) => [farm.appId, `${farm.status}|${farm.paymentStatus}|${farm.farmName}`]));
  const mine = new Set([...assigned.map((farm) => farm.appId), ...clusters]);
  const savedAt = Object.fromEntries(Object.entries(copy.savedAt)
    .filter(([id]) => mine.has(id))
    .map(([id, at]) => [id, seen[id] && copy.seen[id] !== seen[id] ? 1 : at]));

  update({
    farms: kept.map((farm) => farm.appId), clusters, assigned: assigned.length, savedAt, seen,
    listsAt: cutOff ? copy.listsAt : startedAt,
  });

  /* Unless there is unsent work on it, which the coordinator still has to be able to open. */
  if (clusterList?.status === 'fulfilled') {
    const { queue, boundaryDrafts } = useOfflineStore.getState();
    forgetFarmsExcept(new Set([
      ...mine,
      ...queue.filter((item) => item.status !== 'synced').map((item) => item.appId),
      ...Object.keys(boundaryDrafts).map((key) => key.slice(0, key.lastIndexOf('::'))),
    ]));
  }
  if (cutOff) throw (cutOff as PromiseRejectedResult).reason;
}

/** Until when the server is known not to have the one-answer route. */
let inPiecesUntil = 0;

async function farmForOffline(appId: string): Promise<FarmForOffline> {
  if (Date.now() < inPiecesUntil) return farmInPieces(appId);
  try {
    return (await farmsApi.forOffline(appId)).data.data;
  } catch (error) {
    /* A missing farm is answered with a code. A missing route is not. */
    const body = (error as { response?: { data?: { error?: unknown } } }).response?.data;
    if (statusOf(error) !== 404 || typeof body?.error === 'object') throw error;
    inPiecesUntil = Date.now() + 60 * 60 * 1000;
    return farmInPieces(appId);
  }
}

/** The same, from a server that has no single answer for it yet. */
async function farmInPieces(appId: string): Promise<FarmForOffline> {
  const [profile, sites, visits, evidence] = await Promise.all([
    farmsApi.profile(appId),
    sitesApi.list(appId),
    visitsApi.list(appId, { limit: 50 }),
    uploadsApi.photos(appId, 'evidence'),
  ]);
  const siteIds = sites.data.data.sites.map((site) => site.siteId);
  const units: FarmForOffline['units'] = [];
  for (const siteId of siteIds) units.push({ siteId, ...(await unitsApi.list(appId, siteId)).data.data });

  const progress: FarmForOffline['progress'] = [];
  for (const { siteId, unitId } of [
    { siteId: null, unitId: null },
    ...siteIds.map((id) => ({ siteId: id, unitId: null })),
    ...units.flatMap((site) => site.units.map((unit) => ({ siteId: null, unitId: unit.unitId }))),
  ]) {
    const [verification, boundary] = await Promise.all([
      siteId || unitId ? verificationApi.get(appId, unitId ?? undefined, siteId ?? undefined).then((r) => r.data.data) : null,
      boundaryApi.get(appId, siteId ? undefined : unitId ?? '', siteId ?? undefined).then(
        (r) => (r.data as { data: FarmForOffline['progress'][number]['boundary'] }).data,
        (error: unknown) => {
          /* Nobody has walked it. */
          if (statusOf(error) === 404) return null;
          throw error;
        }
      ),
    ]);
    progress.push({ siteId, unitId, verification: verification ?? null, boundary });
  }

  return {
    profile: profile.data.data,
    sites: sites.data.data,
    units,
    visits: visits.data.data,
    evidence: (evidence.data as { data: UploadedPhoto[] }).data,
    progress,
  };
}

/** Puts each piece where the screen that shows it looks. */
export function saveFarm(client: QueryClient, appId: string, farm: FarmForOffline, at: number): void {
  const save = (queryKey: QueryKey, data: unknown) => saveForOffline(client, queryKey, data, at);

  save(['farm-profile', appId], answer(farm.profile));
  save(['sites', appId], answer(farm.sites));
  save(['visits', appId], answer(farm.visits));
  for (const { siteId, ...units } of farm.units) save(['units', appId, siteId], answer(units));

  for (const { siteId, unitId, verification, boundary } of farm.progress) {
    if (verification) {
      save(['verification-record', appId, unitId ?? undefined, siteId ?? undefined], answer(verification));
    }
    if (boundary) save(['boundary', appId, unitId ?? '', siteId ?? ''], boundary);
    /* The farm as a whole counts every photo taken on it, as the server does. */
    save(['evidence-photos', appId, unitId ?? '', siteId ?? ''], answer(farm.evidence.filter((photo) =>
      siteId ? photo.siteId === siteId && !photo.unitId
        : unitId ? photo.unitId === unitId && !photo.siteId
          : true
    )));
  }
}

/** Keeps a farm somebody opened that was not among the ones downloaded. */
export async function keepOpenedFarm(client: QueryClient, appId: string): Promise<void> {
  if (current().savedAt[appId]) return;
  const startedAt = Date.now();
  try {
    saveFarm(client, appId, await farmForOffline(appId), startedAt);
    update({ savedAt: { ...current().savedAt, [appId]: startedAt } });
  } catch (error) {
    console.warn(`${appId} could not be saved for offline use.`, error);
  }
}
