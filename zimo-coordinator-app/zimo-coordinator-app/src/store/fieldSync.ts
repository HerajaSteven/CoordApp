import type { QueryClient } from '@tanstack/react-query';
import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useAuthStore } from '@/store/auth.store';
import { belongsTo, useOfflineStore } from '@/store/offline.store';
import { downloadAgain, downloadForOffline, needsDownload } from '@/store/offlineBootstrap';

/** Asks the phone, and tells React Query, which then stops calling a server it cannot reach. */
export async function checkOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    onlineManager.setOnline(Boolean(state.isConnected) && state.isInternetReachable !== false);
  } catch {
    // Unknown is not offline: the last known answer stands.
  }
  return onlineManager.isOnline();
}

/**
 * Waits longer after each round that got nowhere, up to five minutes, so a
 * phone in a field with one bar does not spend its battery asking.
 */
class Pause {
  private failures = 0;
  private until = 0;

  over(): boolean {
    return Date.now() >= this.until;
  }

  after(succeeded: boolean): void {
    this.failures = succeeded ? 0 : this.failures + 1;
    this.until = succeeded ? 0 : Date.now() + Math.min(5 * 60 * 1000, 5000 * 2 ** this.failures);
  }

  end(): void {
    this.failures = 0;
    this.until = 0;
  }
}

const uploadPause = new Pause();
const downloadPause = new Pause();

/** The network came back, or the coordinator asked. */
export function tryNow(): void {
  uploadPause.end();
  downloadPause.end();
}

function canReachServer(): boolean {
  const { isAuthenticated, sessionExpired } = useAuthStore.getState();
  return isAuthenticated && !sessionExpired && onlineManager.isOnline();
}

function hasUnsentWork(): boolean {
  const mine = useAuthStore.getState().coordinator?.coordinatorId ?? null;
  const { queue, boundaryDrafts } = useOfflineStore.getState();
  return queue.some((item) => item.status !== 'synced' && belongsTo(item, mine))
    || Object.values(boundaryDrafts).some((draft) => draft.endedAt != null);
}

/** Sends what is waiting on the phone. */
export async function sendSavedWork(client: QueryClient, force = false): Promise<void> {
  if (!canReachServer() || !hasUnsentWork() || !(force || uploadPause.over())) return;

  const { isSyncing, sync, markSyncCompleted } = useOfflineStore.getState();
  if (isSyncing) return;
  const round = await sync(force);
  uploadPause.after(!round.interrupted);
  if (round.synced === 0) return;

  downloadAgain(round.farms);
  markSyncCompleted();
  await client.invalidateQueries();
}

/** Brings the copy of the coordinator's farms up to date. */
export async function refreshSavedFarms(client: QueryClient, force = false): Promise<void> {
  if (!canReachServer() || !(force || downloadPause.over())) return;
  if (force) downloadAgain('everything');
  if (!needsDownload()) return;

  const complete = await downloadForOffline(client);
  downloadPause.after(complete);
  if (complete) useOfflineStore.getState().markSyncCompleted();
}
