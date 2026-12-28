import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { focusManager, onlineManager, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/store/auth.store';
import { checkOnline, refreshSavedFarms, sendSavedWork, tryNow } from '@/store/fieldSync';

const EVERY_MS = 10000;

/**
 * Sends saved work and keeps the farms on the phone up to date, by itself.
 *
 * It acts when the network returns, when the app is opened or brought back,
 * when somebody signs in, and every ten seconds in between, so work saved
 * before the app was closed goes out the next time it is open with a signal.
 *
 * Sending and downloading run side by side. A download of many farms takes
 * minutes, and an incident reported in the meantime must not wait for it.
 */
export function useNetworkSync() {
  const client = useQueryClient();
  const coordinatorId = useAuthStore((s) => s.coordinator?.coordinatorId ?? null);
  const sessionExpired = useAuthStore((s) => s.sessionExpired);

  useEffect(() => {
    if (coordinatorId === null || sessionExpired) return undefined;
    let stopped = false;

    const run = async () => {
      if (!(await checkOnline()) || stopped) return;
      const report = (error: unknown) => console.error('Offline work could not be brought up to date.', error);
      void sendSavedWork(client).catch(report);
      void refreshSavedFarms(client).catch(report);
    };
    const runNow = () => {
      tryNow();
      void run();
    };

    runNow();
    const interval = setInterval(() => void run(), EVERY_MS);
    const network = Network.addNetworkStateListener((state) => {
      const wasOnline = onlineManager.isOnline();
      onlineManager.setOnline(Boolean(state.isConnected) && state.isInternetReachable !== false);
      if (!wasOnline && onlineManager.isOnline()) runNow();
    });
    const app = AppState.addEventListener('change', (state) => {
      focusManager.setFocused(state === 'active');
      if (state === 'active') runNow();
    });

    return () => {
      stopped = true;
      clearInterval(interval);
      network.remove();
      app.remove();
    };
  }, [client, coordinatorId, sessionExpired]);
}

/** Whether the server can be reached, as last seen. */
export function useIsOnline(): boolean {
  return useSyncExternalStore((changed) => onlineManager.subscribe(changed), () => onlineManager.isOnline());
}
