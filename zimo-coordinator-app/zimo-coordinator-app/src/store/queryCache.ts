import { QueryCache, hashKey, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { MMKV } from 'react-native-mmkv';

/**
 * What the app has read from the server, kept on the phone.
 *
 * ONE ENTRY PER ANSWER. It was one list holding every answer, rewritten
 * whole each time anything changed and read whole when the app opened. With
 * a caseload of farms saved, that is most of the phone's work. Each answer
 * is now written alone, and read back only when a screen asks for it.
 *
 * Only the answer is kept. The whole HTTP response used to be, and it
 * carries the coordinator's sign-in token.
 */
interface SavedAnswer {
  queryKey: QueryKey;
  data: unknown;
  updatedAt: number;
}

const storage = new MMKV({ id: 'field-answers' });
const legacyStorage = new MMKV({ id: 'field-query-cache' });

const SAVED = new Set([
  'farms',
  'farm-profile',
  'sites',
  'units',
  'clusters',
  'cluster',
  'verification-record',
  'boundary',
  'evidence-photos',
  'visits',
  'categories',
  'map-config',
  'harvest',
]);

/** The second part of these keys is the farm or cluster they are about. */
const ABOUT_ONE_FARM = new Set([
  'farm-profile', 'sites', 'units', 'cluster', 'verification-record', 'boundary', 'evidence-photos', 'visits',
]);

let owner: string | null = null;

function storageKey(queryHash: string): string {
  return `${owner}|${queryHash}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The body and status of an HTTP response, without its headers and request. */
export function answerOnly(value: unknown): unknown {
  return isRecord(value) && 'config' in value && 'headers' in value && 'data' in value
    ? { data: value.data, status: value.status }
    : value;
}

function write(queryHash: string, answer: SavedAnswer): void {
  if (owner === null) return;
  try {
    storage.set(storageKey(queryHash), JSON.stringify({ ...answer, data: answerOnly(answer.data) }));
  } catch (error) {
    console.warn('An answer could not be saved for offline use.', error);
  }
}

function read(queryHash: string): SavedAnswer | null {
  if (owner === null) return null;
  const key = storageKey(queryHash);
  const raw = storage.getString(key);
  if (!raw) return null;

  try {
    const value = JSON.parse(raw) as SavedAnswer;
    if (Array.isArray(value.queryKey) && value.data != null && typeof value.updatedAt === 'number') return value;
  } catch {
    // Unreadable is the same as not saved, and is removed below.
  }
  storage.delete(key);
  return null;
}

/** A query cache that looks on the phone before answering that it has nothing. */
export class SavedQueryCache extends QueryCache {
  private client: QueryClient | null = null;
  private restoring: string | null = null;

  useClient(client: QueryClient): void {
    this.client = client;
  }

  override get<TQueryFnData = unknown, TError = Error, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(
    queryHash: string
  ): Query<TQueryFnData, TError, TData, TQueryKey> | undefined {
    type Found = Query<TQueryFnData, TError, TData, TQueryKey> | undefined;
    const loaded = super.get(queryHash);
    if (loaded || !this.client || this.restoring === queryHash) return loaded as unknown as Found;

    const saved = read(queryHash);
    if (!saved) return undefined;

    this.restoring = queryHash;
    try {
      return super.build(this.client, { queryKey: saved.queryKey, queryHash }, {
        data: saved.data,
        dataUpdateCount: 1,
        dataUpdatedAt: saved.updatedAt,
        error: null,
        errorUpdateCount: 0,
        errorUpdatedAt: 0,
        fetchFailureCount: 0,
        fetchFailureReason: null,
        fetchMeta: null,
        isInvalidated: false,
        status: 'success',
        fetchStatus: 'idle',
      }) as unknown as Found;
    } finally {
      this.restoring = null;
    }
  }

  isLoaded(queryHash: string): boolean {
    return super.get(queryHash) !== undefined;
  }
}

/** Saves an answer that no screen asked for, without holding it in memory. */
export function saveForOffline(client: QueryClient, queryKey: QueryKey, data: unknown, updatedAt: number): void {
  const queryHash = hashKey(queryKey);
  const cache = client.getQueryCache();

  if (cache instanceof SavedQueryCache && cache.isLoaded(queryHash)) {
    /* Something newer may have been read while this was downloading. */
    if ((client.getQueryState(queryKey)?.dataUpdatedAt ?? 0) <= updatedAt) {
      client.setQueryData(queryKey, data, { updatedAt });
    }
    return;
  }
  write(queryHash, { queryKey, data, updatedAt });
}

/** Removes what is saved about farms this coordinator no longer has. */
export function forgetFarmsExcept(keep: ReadonlySet<string>): void {
  if (owner === null) return;
  const prefix = `${owner}|`;

  for (const key of storage.getAllKeys()) {
    if (!key.startsWith(prefix)) continue;
    try {
      const [kind, appId] = JSON.parse(key.slice(prefix.length)) as unknown[];
      if (typeof kind === 'string' && typeof appId === 'string' && ABOUT_ONE_FARM.has(kind) && !keep.has(appId)) {
        storage.delete(key);
      }
    } catch {
      storage.delete(key);
    }
  }
}

/*
  What an earlier version saved, carried over once. An update can arrive the
  evening before a coordinator goes where there is no signal, and must not
  cost them the farms they already had.
*/
function carryOver(coordinatorId: string): void {
  legacyStorage.delete('queries');
  const legacyKey = `queries:${encodeURIComponent(coordinatorId)}`;
  const raw = legacyStorage.getString(legacyKey);
  if (!raw) return;

  try {
    for (const saved of JSON.parse(raw) as SavedAnswer[]) {
      if (!Array.isArray(saved?.queryKey) || saved.data == null || !isSaved(saved.queryKey)) continue;
      let data = answerOnly(saved.data);
      /* Walks were saved in a shape the walk screen could not read. */
      if (saved.queryKey[0] === 'boundary' && isRecord(data) && 'status' in data && isRecord(data.data)) {
        data = data.data.data ?? null;
      }
      if (data !== null) write(hashKey(saved.queryKey), { ...saved, data });
    }
  } catch (error) {
    console.warn('The earlier offline copy could not be read.', error);
  }
  legacyStorage.delete(legacyKey);
}

function isSaved(queryKey: QueryKey): boolean {
  if (typeof queryKey[0] !== 'string' || !SAVED.has(queryKey[0])) return false;
  /* Searches are answered from the saved list, so their results are not kept. */
  return queryKey[0] !== 'farms' || queryKey.length === 1;
}

const listening = new WeakSet<QueryClient>();

export function activateQueryCache(client: QueryClient, coordinatorId: string | null): void {
  owner = null;
  client.clear();
  owner = coordinatorId === null ? null : encodeURIComponent(coordinatorId);
  if (coordinatorId !== null) carryOver(coordinatorId);

  if (listening.has(client)) return;
  listening.add(client);

  const cache = client.getQueryCache();
  if (cache instanceof SavedQueryCache) cache.useClient(client);
  cache.subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    const { queryKey, queryHash, state } = event.query;
    if (state.data == null || !isSaved(queryKey)) return;
    write(queryHash, { queryKey, data: state.data, updatedAt: state.dataUpdatedAt });
  });
}
