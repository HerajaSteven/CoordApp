import { create } from 'zustand';
import * as Network from 'expo-network';
import { authApi } from '@/services/api';
import { extractAuthPayload } from '@/services/api/authPayload';
import { onSignInEnded, refreshSession, tokenStorage } from '@/services/api/client';
import type { Coordinator } from '@/types';

interface AuthState {
  coordinator: Coordinator | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  /** Still them, still open, but nothing can be sent until they sign in again. */
  sessionExpired: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  loadSession: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  coordinator: null,
  isAuthenticated: false,
  isLoading: true,
  sessionExpired: false,

  loadSession: async () => {
    set({ isLoading: true });
    try {
      const token = await tokenStorage.getAccess();
      const coordinator = await tokenStorage.getCoordinator<Coordinator>();
      if (!coordinator) {
        set({ isAuthenticated: false, isLoading: false });
        return;
      }

      /* Without a token the app still opens: their farms and unsent work are here. */
      set({ coordinator, isAuthenticated: true, isLoading: false, sessionExpired: !token });
      if (token) void refreshSessionSilently();
    } catch (error) {
      console.error('Saved session could not be restored securely.', error);
      set({ isLoading: false });
    }
  },

  login: async (email, password) => {
    const { data } = await authApi.login({ email, password });
    const auth = extractAuthPayload(data);
    if (!auth.coordinator) {
      throw new Error('Login response did not include a coordinator profile.');
    }
    try {
      await tokenStorage.setTokens(auth.accessToken, auth.refreshToken);
      await tokenStorage.setCoordinator(auth.coordinator);
    } catch (err) {
      const details = err instanceof Error && err.message
        ? ` ${err.message}`
        : '';
      throw new Error(`Login succeeded but failed to save your session securely.${details}`);
    }
    set({
      coordinator: auth.coordinator,
      isAuthenticated: true,
      isLoading: false,
      sessionExpired: false,
    });
  },

  logout: async () => {
    try {
      await authApi.logout();
    } catch {
      // Ignore logout errors — clear local state regardless
    }
    await tokenStorage.clear();
    set({ coordinator: null, isAuthenticated: false, sessionExpired: false });
  },
}));

async function refreshSessionSilently(): Promise<void> {
  try {
    const network = await Network.getNetworkStateAsync();
    if (!network.isConnected || network.isInternetReachable === false) return;
    await refreshSession();
  } catch (error) {
    console.warn('The sign-in was not renewed. It is tried again with the next request.', error);
  }
}

/*
  AN OLD SIGN-IN DOES NOT CLOSE THE APP. It used to, wherever the coordinator
  was standing, and they could not get back in without a network. Only a
  suspended account is closed.
*/
onSignInEnded((reason) => {
  if (reason === 'expired') {
    if (useAuthStore.getState().coordinator) useAuthStore.setState({ sessionExpired: true });
    return;
  }

  useAuthStore.setState({ coordinator: null, isAuthenticated: false, sessionExpired: false });
  void tokenStorage.clear().catch((error: unknown) => {
    console.error('Rejected session credentials could not be fully cleared.', error);
  });
});
