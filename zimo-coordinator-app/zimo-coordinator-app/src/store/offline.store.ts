import { useMemo } from 'react';
import { create } from 'zustand';
import { MMKV } from 'react-native-mmkv';
import { randomUUID } from 'expo-crypto';
import { syncApi, uploadsApi } from '@/services/api';
import { uploadCapturedFile } from '@/features/camera/platformFile';
import { useAuthStore } from '@/store/auth.store';
import { getErrorMessage } from '@/utils/errors';
import { fileExists, savedPhotoUri } from '@/utils/localFiles';
import type { OfflineQueueItem, SyncCollection } from '@/types';

const storage = new MMKV({ id: 'offline-queue' });
const QUEUE_KEY = 'queue';
const BOUNDARY_DRAFTS_KEY = 'boundary-drafts';
const LAST_SYNC_KEY = 'last-sync-at';

function signedInCoordinator(): string | null {
  return useAuthStore.getState().coordinator?.coordinatorId ?? null;
}

/**
 * Whether a queued item is this coordinator's to see and send.
 *
 * Items queued before ownership was recorded have no owner and stay with
 * whoever is signed in, which is how they behaved before.
 */
export function belongsTo(item: Pick<OfflineQueueItem, 'ownerId'>, coordinatorId: string | null): boolean {
  return coordinatorId !== null && (item.ownerId === undefined || item.ownerId === coordinatorId);
}

export interface BoundaryDraftPoint {
  lat: number;
  lng: number;
  accuracyMeters: number;
  timestamp: string;
  /** The edge from the previous fix to this one could not be walked. */
  bridged?: boolean;
  bridgeReason?: string;
}

export interface BoundaryWalkDraft {
  points: BoundaryDraftPoint[];
  updatedAt: number;
  /**
   * When the coordinator declared the walk finished, if they have.
   *
   * STOPPING AND FINISHING ARE NOT THE SAME THING, and the screen used to
   * treat them as one. "Stop & Save" halted the recording and attempted
   * an upload, and if the upload failed the walk went back to offering
   * "Resume" — so a completed perimeter sat there inviting more points to
   * be appended to it, which is how a trace turns into two separate
   * traverses joined by a straight line.
   *
   * Set, it means the walking is over and only the upload is outstanding.
   * Resume is not offered, and the size is worked out and shown.
   */
  endedAt?: number;
}

/** Use Expo's native UUID generator: the global Web Crypto API is not in every React Native runtime. */
function generateId(): string {
  return randomUUID();
}

function loadQueue(): OfflineQueueItem[] {
  try {
    const raw = storage.getString(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) as OfflineQueueItem[] : [];
    return parsed.map((item) => ({ ...item, status: item.status ?? 'pending' }));
  } catch {
    return [];
  }
}

function saveQueue(items: OfflineQueueItem[]) {
  storage.set(QUEUE_KEY, JSON.stringify(items));
}

function loadBoundaryDrafts(): Record<string, BoundaryWalkDraft> {
  try {
    const raw = storage.getString(BOUNDARY_DRAFTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, BoundaryWalkDraft>) : {};
  } catch {
    return {};
  }
}

function saveBoundaryDrafts(drafts: Record<string, BoundaryWalkDraft>) {
  storage.set(BOUNDARY_DRAFTS_KEY, JSON.stringify(drafts));
}

export function boundaryDraftKey(appId: string, unitId: unknown, siteId?: unknown): string {
  const scope = typeof siteId === 'string'
    ? `site:${siteId}`
    : typeof unitId === 'string' ? unitId : '';
  return `${appId}::${scope}`;
}

export function boundaryDraftMatchesQueuedWalk(
  draft: BoundaryWalkDraft | undefined,
  payload: Record<string, unknown>
): boolean {
  const queuedPoints = payload.points;
  if (!draft || !Array.isArray(queuedPoints) || queuedPoints.length !== draft.points.length) {
    return false;
  }

  return draft.points.every((point, index) => {
    const queued = queuedPoints[index];
    if (!queued || typeof queued !== 'object') return false;

    const queuedPoint = queued as Record<string, unknown>;
    const capturedAt = typeof queuedPoint.capturedAt === 'string'
      ? Date.parse(queuedPoint.capturedAt)
      : Number.NaN;

    return point.lat === queuedPoint.lat
      && point.lng === queuedPoint.lng
      && point.accuracyMeters === queuedPoint.accuracyMeters
      && Date.parse(point.timestamp) === capturedAt;
  });
}

function parseBoundaryDraftKey(key: string): { appId: string; unitId: string | null; siteId: string | null } {
  const separator = key.lastIndexOf('::');
  if (separator < 0) return { appId: key, unitId: null, siteId: null };

  const appId = key.slice(0, separator);
  const scope = key.slice(separator + 2);
  if (scope.startsWith('site:')) {
    return { appId, unitId: null, siteId: scope.slice('site:'.length) || null };
  }

  return { appId, unitId: scope || null, siteId: null };
}

function boundaryWalkPayload(draft: BoundaryWalkDraft, unitId: string | null, siteId: string | null) {
  return {
    points: draft.points.map((point) => ({
      lat: point.lat,
      lng: point.lng,
      accuracyMeters: point.accuracyMeters,
      capturedAt: point.timestamp,
      bridged: point.bridged,
      bridgeReason: point.bridgeReason,
    })),
    unitId,
    siteId,
  };
}

export interface SyncRound {
  synced: number;
  conflicts: number;
  errors: number;
  /** The farms and clusters something was sent for. */
  farms: string[];
  /** The network, the server or the sign-in gave out before the end. */
  interrupted: boolean;
}

interface OfflineState {
  queue: OfflineQueueItem[];
  boundaryDrafts: Record<string, BoundaryWalkDraft>;
  isSyncing: boolean;
  lastSyncAt: number | null;
  enqueue: (
    collection: SyncCollection,
    appId: string,
    payload: Record<string, unknown>
  ) => string;
  saveBoundaryDraft: (
    appId: string,
    points: Array<Omit<BoundaryDraftPoint, 'timestamp'> & { timestamp: Date | string }>
  ) => void;
  /** Declare the walking finished. The upload may still be outstanding. */
  endBoundaryDraft: (appId: string) => void;
  clearBoundaryDraft: (appId: string) => void;
  queueBoundaryDraft: (draftKey: string, markCompleted?: boolean) => string;
  sync: (force?: boolean) => Promise<SyncRound>;
  markSyncCompleted: () => void;
  clearQueue: () => void;
}

export const useOfflineStore = create<OfflineState>((set, get) => ({
  queue: loadQueue(),
  boundaryDrafts: loadBoundaryDrafts(),
  isSyncing: false,
  lastSyncAt: storage.getNumber(LAST_SYNC_KEY) ?? null,

  enqueue: (collection, appId, payload) => {
    const item: OfflineQueueItem = {
      clientId: generateId(),
      collection,
      appId,
      payload,
      clientTimestamp: new Date().toISOString(),
      createdAt: Date.now(),
      status: 'pending',
      ownerId: signedInCoordinator() ?? undefined,
    };

    /*
      SOME THINGS DESCRIBE A STATE, NOT AN EVENT.

      A boundary walk and a farm's centre point are each the whole answer
      for that farm — a second one supersedes the first rather than adding
      to it. Appending them would queue the same walk again on every press
      of a failing save button, and the server would then apply several
      copies in whatever order they arrived, the last one winning by luck.

      Points on a live walk are the opposite: each is its own event and
      every one of them counts, so `boundaryPoints` is never collapsed.
    */
    const latestWins: SyncCollection[] = ['boundaryWalks', 'gpsCenters', 'fieldActions', 'photos'];
    /*
      Superseded per UNIT, not per farm. A farm can have many ponds or
      plots, each with its own boundary, and matching on the farm alone
      would have let one unit's queued walk evict another's — the same
      collision the stored draft had.
    */
    const unitOf = (p: Record<string, unknown> | undefined) => {
      if (p?.action === 'verifySite') return typeof p.siteId === 'string' ? p.siteId : '';
      if (typeof p?.siteId === 'string') return `site:${p.siteId}`;
      return typeof p?.unitId === 'string' ? p.unitId : '';
    };
    const kept = latestWins.includes(collection)
      ? get().queue.filter(
          (q) =>
            !(
              q.collection === collection
              && q.appId === appId
              /* Never let one coordinator's save evict another's. */
              && (q.ownerId === undefined || q.ownerId === item.ownerId)
              && unitOf(q.payload) === unitOf(payload)
              && (collection !== 'fieldActions' || q.payload?.action === payload.action)
              /* A photo for no particular slot is one of several, not a retake. */
              && (collection !== 'photos'
                || (typeof payload.slotKey === 'string' && q.payload?.slotKey === payload.slotKey))
            )
        )
      : get().queue;

    const updated = [...kept, item];
    saveQueue(updated);
    set({ queue: updated });
    return item.clientId;
  },

  saveBoundaryDraft: (appId, points) => {
    const boundaryDrafts = {
      ...get().boundaryDrafts,
      [appId]: {
        points: points.map((point) => ({
          lat: point.lat,
          lng: point.lng,
          accuracyMeters: point.accuracyMeters,
          timestamp: point.timestamp instanceof Date ? point.timestamp.toISOString() : point.timestamp,
          /* Carried, or an unwalkable edge becomes an unexplained shortcut. */
          bridged: point.bridged,
          bridgeReason: point.bridgeReason,
        })),
        updatedAt: Date.now(),
        /*
          Recording more points un-ends a walk. If somebody resumed a
          finished one, it is being walked again and the declaration no
          longer holds.
        */
        endedAt: undefined,
      },
    };
    saveBoundaryDrafts(boundaryDrafts);
    set({ boundaryDrafts });
  },

  endBoundaryDraft: (appId) => {
    const existing = get().boundaryDrafts[appId];

    if (!existing) {
      return;
    }

    const boundaryDrafts = {
      ...get().boundaryDrafts,
      [appId]: { ...existing, endedAt: Date.now() },
    };
    saveBoundaryDrafts(boundaryDrafts);
    set({ boundaryDrafts });
  },

  clearBoundaryDraft: (appId) => {
    const boundaryDrafts = { ...get().boundaryDrafts };
    delete boundaryDrafts[appId];
    saveBoundaryDrafts(boundaryDrafts);
    set({ boundaryDrafts });
  },

  queueBoundaryDraft: (draftKey, markCompleted = false) => {
    let draft = get().boundaryDrafts[draftKey];
    if (!draft) throw new Error('The saved boundary walk could not be found on this device.');

    if (draft.endedAt == null) {
      if (!markCompleted) throw new Error('Confirm that the saved boundary walk is complete before queuing it.');
      get().endBoundaryDraft(draftKey);
      draft = get().boundaryDrafts[draftKey];
    }

    if (draft.points.length < 3) {
      throw new Error('A boundary walk needs at least 3 GPS points before it can be queued.');
    }

    const { appId, unitId, siteId } = parseBoundaryDraftKey(draftKey);
    if (!appId) throw new Error('The saved boundary walk has no farm or cluster id.');

    const payload = boundaryWalkPayload(draft, unitId, siteId);
    const existing = get().queue.find((item) =>
      item.collection === 'boundaryWalks'
      && item.appId === appId
      && boundaryDraftKey(item.appId, item.payload?.unitId, item.payload?.siteId) === draftKey
      && boundaryDraftMatchesQueuedWalk(draft, item.payload)
    );

    return existing?.clientId ?? get().enqueue('boundaryWalks', appId, payload);
  },

  sync: async (force = false) => {
    const round: SyncRound = { synced: 0, conflicts: 0, errors: 0, farms: [], interrupted: false };
    const owner = signedInCoordinator();
    if (owner === null || get().isSyncing) return round;

    set({ isSyncing: true });
    try {
      recoverEndedBoundaryDrafts();
      const now = Date.now();
      const work = get().queue
        .filter((item) => {
          /* Another coordinator's work waits for them to sign in again. */
          if (item.status === 'synced' || !belongsTo(item, owner)) return false;
          if (item.status !== 'failed' || force || item.lastAttemptAt === undefined) return true;
          return now - item.lastAttemptAt >= Math.min(5 * 60 * 1000, 1000 * 2 ** Math.min(item.attempts ?? 1, 8));
        })
        .sort((a, b) => sendingOrder(a) - sendingOrder(b) || a.createdAt - b.createdAt);

      await sendAll(work.filter((item) => item.collection !== 'photos' && !closesVerification(item)), owner, round);
      await sendPhotos(work.filter((item) => item.collection === 'photos'), owner, round);

      /* A verification cannot be closed before its photos are there to be looked at. */
      const missingPhotos = new Set(get().queue
        .filter((item) => item.collection === 'photos' && item.status !== 'synced')
        .map(subjectOf));
      const closing = work.filter(closesVerification);
      for (const item of closing.filter((entry) => missingPhotos.has(subjectOf(entry)))) {
        settle(item.clientId, { lastError: 'Waiting for the photos to be sent first.' });
      }
      await sendAll(closing.filter((item) => !missingPhotos.has(subjectOf(item))), owner, round);
    } catch (error) {
      if (!(error instanceof RoundStopped)) console.error('Offline sync could not complete.', error);
      round.interrupted = true;
    } finally {
      dropOldSent();
      set({ isSyncing: false });
    }
    round.farms = [...new Set(round.farms)];
    return round;
  },

  markSyncCompleted: () => {
    const lastSyncAt = Date.now();
    storage.set(LAST_SYNC_KEY, lastSyncAt);
    set({ lastSyncAt });
  },

  clearQueue: () => {
    const owner = signedInCoordinator();
    const kept = get().queue.filter((item) => item.status === 'synced' || !belongsTo(item, owner));
    saveQueue(kept);
    set({ queue: kept });
  },
}));

/** The network, the server or the sign-in gave out. What is left has not been refused, only not sent. */
class RoundStopped extends Error {}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

/** Whether the server refused this one thing, rather than not being there to ask. */
function isRefusal(error: unknown): boolean {
  const status = statusOf(error);
  return status !== undefined && status >= 400 && status < 500 && ![401, 408, 429].includes(status);
}

/**
 * Records what happened to one item, on the queue as it is NOW.
 *
 * The queue used to be copied when a round began and put back when it ended.
 * A round carrying photos takes minutes, and anything the coordinator saved
 * in those minutes was wiped by the copy. It also recorded nothing until the
 * end, so an app closed midway had forgotten what it had already sent.
 */
function settle(clientId: string, change: Partial<OfflineQueueItem>): void {
  const queue = useOfflineStore.getState().queue.map((item) => (item.clientId === clientId ? { ...item, ...change } : item));
  saveQueue(queue);
  useOfflineStore.setState({ queue });
}

function sent(item: OfflineQueueItem, round: SyncRound): void {
  settle(item.clientId, { status: 'synced', syncedAt: Date.now(), lastError: undefined });
  round.synced += 1;
  round.farms.push(item.appId);

  if (item.collection === 'boundaryWalks') {
    const draftKey = boundaryDraftKey(item.appId, item.payload?.unitId, item.payload?.siteId);
    const { boundaryDrafts, clearBoundaryDraft } = useOfflineStore.getState();
    if (boundaryDraftMatchesQueuedWalk(boundaryDrafts[draftKey], item.payload)) clearBoundaryDraft(draftKey);
  }
}

function notSent(item: OfflineQueueItem, message: string, round: SyncRound, conflict = false): void {
  settle(item.clientId, {
    status: 'failed',
    attempts: (item.attempts ?? 0) + 1,
    lastAttemptAt: Date.now(),
    lastError: message,
  });
  if (conflict) round.conflicts += 1;
  else round.errors += 1;
}

const KEPT_SENT = 100;

/** Only what the server has confirmed is ever dropped to keep the list short. */
function dropOldSent(): void {
  const { queue } = useOfflineStore.getState();
  const old = new Set(queue.filter((item) => item.status === 'synced')
    .sort((a, b) => (b.syncedAt ?? 0) - (a.syncedAt ?? 0))
    .slice(KEPT_SENT)
    .map((item) => item.clientId));
  if (old.size === 0) return;
  const kept = queue.filter((item) => !old.has(item.clientId));
  saveQueue(kept);
  useOfflineStore.setState({ queue: kept });
}

const CLOSING_ORDER = ['evidenceComplete', 'certify', 'submit', 'approve'];
const STEP_ORDER = ['identity', 'farmType', 'gps', 'walk', 'landOwnership', 'infrastructure', 'capacity'];

function closesVerification(item: OfflineQueueItem): boolean {
  return item.collection === 'fieldActions' && CLOSING_ORDER.includes(String(item.payload.action));
}

/**
 * An emergency first, then what other work depends on, then each step after
 * the one the server requires before it. A step redone on the phone moves to
 * the end of the queue, so the order things were saved in is not enough.
 */
function sendingOrder(item: OfflineQueueItem): number {
  if (item.collection === 'incidents') return 0;
  if (item.collection === 'sites') return 1;
  if (item.collection === 'units') return 2;
  if (closesVerification(item)) {
    /* Units, then sites, then the farm: a farm is approved once its units are. */
    const scope = item.payload.unitId ? 0 : item.payload.siteId ? 1 : 2;
    return 100 + CLOSING_ORDER.indexOf(String(item.payload.action)) * 3 + scope;
  }
  const step = item.collection === 'gpsCenters' ? 'gps'
    : item.collection === 'boundaryWalks' ? 'walk'
      : String(item.payload.action);
  const position = STEP_ORDER.indexOf(step);
  return position >= 0 ? 10 + position : 50;
}

function subjectOf(item: OfflineQueueItem): string {
  return boundaryDraftKey(item.appId, item.payload.unitId, item.payload.siteId);
}

const MOST_ITEMS = 25;
const MOST_CHARACTERS = 500_000;
/** Halved when a batch does not get through, so a weak signal is offered less at a time. */
let batchItems = MOST_ITEMS;

function nextBatch(items: OfflineQueueItem[]): OfflineQueueItem[] {
  const batch: OfflineQueueItem[] = [];
  let size = 0;
  for (const item of items.slice(0, batchItems)) {
    size += JSON.stringify(item).length;
    if (batch.length > 0 && size > MOST_CHARACTERS) break;
    batch.push(item);
  }
  return batch;
}

async function sendAll(items: OfflineQueueItem[], owner: string, round: SyncRound): Promise<void> {
  let left = items;
  while (left.length > 0) {
    const batch = nextBatch(left);
    left = left.slice(batch.length);
    await sendBatch(batch, owner, round);
  }
}

async function sendBatch(batch: OfflineQueueItem[], owner: string, round: SyncRound): Promise<void> {
  /* Sent under whoever is signed in now, which must still be who saved it. */
  if (signedInCoordinator() !== owner) throw new RoundStopped();

  let results: Map<string, { status: string; message?: string }>;
  try {
    const { data } = await syncApi.batch(batch);
    results = new Map(data.data.results.map((result) => [result.clientId, result]));
    batchItems = Math.min(MOST_ITEMS, batchItems * 2);
  } catch (error) {
    if (!isRefusal(error)) {
      batchItems = Math.max(1, Math.floor(batch.length / 2));
      /*
        On its own and still no answer: it steps aside, so the next round
        starts with something else. Not when there is simply no network or
        no sign-in, which says nothing about the item.
      */
      const status = statusOf(error);
      const timedOut = (error as { code?: string }).code === 'ECONNABORTED';
      if (batch.length === 1 && (timedOut || (status !== undefined && status >= 500))) {
        notSent(batch[0]!, getErrorMessage(error), round);
      }
      throw new RoundStopped();
    }
    /* Refused together: one at a time, so the one it will not take does not hold back the rest. */
    if (batch.length > 1) {
      for (const item of batch) await sendBatch([item], owner, round);
      return;
    }
    notSent(batch[0]!, getErrorMessage(error, 'The server did not accept this.'), round);
    return;
  }

  for (const item of batch) {
    const result = results.get(item.clientId);
    if (result?.status === 'synced' || result?.status === 'duplicate') sent(item, round);
    else notSent(item, result?.message ?? 'The server did not confirm this item.', round, result?.status === 'conflict');
  }
}

async function sendPhotos(photos: OfflineQueueItem[], owner: string, round: SyncRound): Promise<void> {
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
  const number = (value: unknown) => (typeof value === 'number' ? value : undefined);

  for (const item of photos) {
    if (signedInCoordinator() !== owner) throw new RoundStopped();
    const { payload } = item;
    const localUri = savedPhotoUri(String(payload.localUri));
    let fileId = item.fileId;
    try {
      if (!fileId) {
        if (!(await fileExists(localUri))) {
          notSent(item, 'This photo is no longer on the phone. Take it again.', round);
          continue;
        }
        fileId = await uploadCapturedFile({
          localUri,
          filename: String(payload.filename),
          mimeType: String(payload.mimeType),
          clientId: item.clientId,
        });
        settle(item.clientId, { fileId });
      }
      await uploadsApi.confirmPhoto(item.appId, {
        relatedTo: String(payload.relatedTo),
        slotKey: text(payload.slotKey),
        fileId,
        capturedAt: String(payload.capturedAt),
        gpsTagLat: number(payload.gpsTagLat),
        gpsTagLng: number(payload.gpsTagLng),
        unitId: text(payload.unitId),
        siteId: text(payload.siteId),
      }, item.clientId);
      sent(item, round);
    } catch (error) {
      if (isRefusal(error)) {
        /* Whatever was wrong may be with the stored file, so the next try sends it afresh. */
        settle(item.clientId, { fileId: undefined });
        notSent(item, getErrorMessage(error, 'The photo was not accepted.'), round);
        continue;
      }
      /*
        A photo that keeps breaking the connection steps aside for the
        others. A sign-in that ran out says nothing about the photo.
      */
      const status = statusOf(error);
      if (status === undefined) notSent(item, 'The connection dropped while this photo was sending.', round);
      else if (status >= 500) notSent(item, getErrorMessage(error), round);
      throw new RoundStopped();
    }
  }
}

/**
 * The queue as the signed-in coordinator should see it: their own work, and
 * how many items another coordinator left on this phone.
 */
export function useMyQueue(): { queue: OfflineQueueItem[]; pending: OfflineQueueItem[]; othersWaiting: number } {
  const coordinatorId = useAuthStore((s) => s.coordinator?.coordinatorId ?? null);
  const all = useOfflineStore((s) => s.queue);
  return useMemo(() => {
    const queue = all.filter((item) => belongsTo(item, coordinatorId));
    return {
      queue,
      pending: queue.filter((item) => item.status !== 'synced'),
      othersWaiting: all.filter((item) => item.status !== 'synced' && !belongsTo(item, coordinatorId)).length,
    };
  }, [all, coordinatorId]);
}

function recoverEndedBoundaryDrafts(): void {
  /* Queued with nobody signed in, a walk would belong to whoever is next. */
  if (signedInCoordinator() === null) return;
  const { boundaryDrafts, queueBoundaryDraft } = useOfflineStore.getState();
  for (const [draftKey, draft] of Object.entries(boundaryDrafts)) {
    if (draft.endedAt != null && draft.points.length >= 3) {
      queueBoundaryDraft(draftKey);
    }
  }
}

recoverEndedBoundaryDrafts();
