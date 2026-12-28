import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import * as SecureStore from 'expo-secure-store';
import * as Network from 'expo-network';
import { AppState, AppStateStatus, Platform } from 'react-native';
import { extractAuthPayload } from '@/services/api/authPayload';
import { Sentry } from '@/config/sentry';

declare module 'axios' {
  interface AxiosRequestConfig {
    retryOnNetworkError?: boolean;
    maxNetworkRetries?: number;
  }
}

const RAW_API_BASE_URL = process.env.EXPO_PUBLIC_API_URL?.trim();

function getDefaultApiBaseUrl(): string {
  // Android emulators must call host machine services through 10.0.2.2.
  if (Platform.OS === 'android') return 'http://10.0.2.2:4000';
  return 'http://localhost:4000';
}

function normalizeApiBaseUrl(url?: string): string {
  const fallback = getDefaultApiBaseUrl();
  if (!url) return fallback;

  if (Platform.OS === 'android' && /localhost|127\.0\.0\.1/.test(url)) {
    return url.replace(/localhost|127\.0\.0\.1/g, '10.0.2.2');
  }

  return url;
}

export const API_BASE_URL = normalizeApiBaseUrl(RAW_API_BASE_URL);

if (__DEV__) {
  console.log(`[api] base URL: ${API_BASE_URL}`);
}

const DEFAULT_NETWORK_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 350;
const RETRYABLE_METHODS = new Set(['get', 'head', 'options']);
const RETRYABLE_SERVER_STATUS = new Set([502, 503, 504]);

const KEYS = {
  ACCESS_TOKEN: 'zimo_access_token',
  REFRESH_TOKEN: 'zimo_refresh_token',
  COORDINATOR: 'zimo_coordinator_profile',
} as const;

export const tokenStorage = {
  getAccess: () => SecureStore.getItemAsync(KEYS.ACCESS_TOKEN),
  getRefresh: () => SecureStore.getItemAsync(KEYS.REFRESH_TOKEN),
  getCoordinator: async <T,>(): Promise<T | null> => {
    const saved = await SecureStore.getItemAsync(KEYS.COORDINATOR);
    return saved ? JSON.parse(saved) as T : null;
  },
  setCoordinator: (coordinator: unknown) =>
    SecureStore.setItemAsync(KEYS.COORDINATOR, JSON.stringify(coordinator)),
  setTokens: async (access: string, refresh: string) => {
    await Promise.all([
      SecureStore.setItemAsync(KEYS.ACCESS_TOKEN, access),
      SecureStore.setItemAsync(KEYS.REFRESH_TOKEN, refresh),
    ]);
  },
  /** The sign-in only: the app still knows whose work it holds. */
  clearTokens: async () => {
    await Promise.allSettled([
      SecureStore.deleteItemAsync(KEYS.ACCESS_TOKEN),
      SecureStore.deleteItemAsync(KEYS.REFRESH_TOKEN),
    ]);
  },
  clear: async () => {
    const results = await Promise.allSettled([
      SecureStore.deleteItemAsync(KEYS.ACCESS_TOKEN),
      SecureStore.deleteItemAsync(KEYS.REFRESH_TOKEN),
      SecureStore.deleteItemAsync(KEYS.COORDINATOR),
    ]);
    const failures = results.filter((result) => result.status === 'rejected');
    if (failures.length > 0) {
      throw new Error(`Failed to clear ${failures.length} secure session value(s).`);
    }
  },
};

/**
 * Why the server no longer takes this sign-in.
 *
 * `expired`: too old, or already replaced. The coordinator is still the
 * coordinator, so the app stays open and only asks them to sign in again
 * before sending. `refused`: the account was suspended.
 */
export type SignInEnded = 'expired' | 'refused';

let signInEndedHandler: ((reason: SignInEnded) => void) | null = null;

export function onSignInEnded(handler: (reason: SignInEnded) => void): void {
  signInEndedHandler = handler;
}

let refreshing: Promise<string> | null = null;

/**
 * A new access token. Everybody who needs one at the same moment shares the
 * request: each refresh token works once, so two requests with the same one
 * signed the coordinator out.
 */
export function refreshSession(): Promise<string> {
  refreshing ??= exchangeRefreshToken().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function exchangeRefreshToken(): Promise<string> {
  const presented = await tokenStorage.getRefresh();
  if (!presented) {
    signInEndedHandler?.('expired');
    throw new Error('There is no saved sign-in to renew.');
  }

  try {
    const { data } = await axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken: presented }, { timeout: 30000 });
    const tokens = extractAuthPayload(data);
    /* Signed out, or in as somebody else, while this was on its way. */
    if ((await tokenStorage.getRefresh()) !== presented) throw new Error('The sign-in changed while it was being renewed.');
    await tokenStorage.setTokens(tokens.accessToken, tokens.refreshToken);
    return tokens.accessToken;
  } catch (error) {
    const response = (error as AxiosError<{ error?: { code?: string } }>).response;
    if ((await tokenStorage.getRefresh()) === presented) {
      if (response?.status === 401) {
        await tokenStorage.clearTokens();
        signInEndedHandler?.('expired');
      }
      /* The service's own answer, not a hotel wifi page's. */
      if (response?.status === 403 && response.data?.error?.code) signInEndedHandler?.('refused');
    }
    throw error;
  }
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  timeoutErrorMessage: 'Request timed out. Server did not respond.',
  headers: { 'Content-Type': 'application/json' },
});

type RequestMeta = {
  startedAt: number;
  appStateAtRequest: AppStateStatus;
  requestId: string;
};

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _retryCount?: number;
  _meta?: RequestMeta;
  retryOnNetworkError?: boolean;
  maxNetworkRetries?: number;
};

let currentAppState: AppStateStatus = AppState.currentState;
let lastAppStateChangeAt = Date.now();

AppState.addEventListener('change', (nextState) => {
  currentAppState = nextState;
  lastAppStateChangeAt = Date.now();
});

function isRetriableNetworkError(error: AxiosError): boolean {
  if (error.response) return false;

  const code = error.code?.toUpperCase();
  return (
    code === 'ERR_NETWORK' ||
    code === 'ECONNABORTED' ||
    code === 'ETIMEDOUT' ||
    error.message === 'Network Error' ||
    error.message.toLowerCase().includes('timeout')
  );
}

function shouldRetryRequest(config?: RetryableRequestConfig): boolean {
  if (!config) return false;

  if (config.retryOnNetworkError === true) return true;

  const method = (config.method ?? 'get').toLowerCase();
  return RETRYABLE_METHODS.has(method);
}

function isRetriableServerError(error: AxiosError): boolean {
  const status = error.response?.status;
  return typeof status === 'number' && RETRYABLE_SERVER_STATUS.has(status);
}

function getRetryDelayMs(retryCount: number): number {
  const exponentialBackoff = DEFAULT_RETRY_DELAY_MS * 2 ** retryCount;
  const jitter = Math.floor(Math.random() * 120);
  return exponentialBackoff + jitter;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function getNetworkStateSnapshot(): Promise<Record<string, unknown>> {
  try {
    const state = await Network.getNetworkStateAsync();
    return {
      networkType: state.type,
      isConnected: state.isConnected,
      isInternetReachable: state.isInternetReachable,
    };
  } catch {
    return { networkStateReadFailed: true };
  }
}

// Attach access token to every request
api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const requestConfig = config as RetryableRequestConfig;
  requestConfig._meta = {
    startedAt: Date.now(),
    appStateAtRequest: currentAppState,
    requestId: `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
  };

  const token = await tokenStorage.getAccess();
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auto-refresh on 401
api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as RetryableRequestConfig | undefined;
    /* A refused password is an answer, not a sign-in to renew. */
    if (error.response?.status === 401 && original && !original._retry && !original.url?.startsWith('/auth/')) {
      original._retry = true;
      try {
        original.headers.Authorization = `Bearer ${await refreshSession()}`;
      } catch {
        return Promise.reject(error);
      }
      return api(original);
    }

    if ((isRetriableNetworkError(error) || isRetriableServerError(error)) && shouldRetryRequest(original)) {
      const retryCount = original?._retryCount ?? 0;
      const maxRetries = original?.maxNetworkRetries ?? DEFAULT_NETWORK_RETRIES;

      if (original && retryCount < maxRetries) {
        original._retryCount = retryCount + 1;
        await sleep(getRetryDelayMs(retryCount));
        return api(original);
      }
    }

    // Report genuine server errors (5xx) and network failures to Sentry.
    // Skip 4xx — those are expected validation/permission responses the UI
    // already handles, and reporting every one would just be noise.
    const status = error.response?.status;
    if (!status || status >= 500) {
      const meta = original?._meta;
      const now = Date.now();
      const network = await getNetworkStateSnapshot();

      Sentry.captureException(error, {
        tags: {
          axios_error: !status ? 'network_or_timeout' : 'server_error',
          axios_code: error.code ?? 'unknown',
        },
        extra: {
          url: original?.url,
          method: original?.method,
          status,
          code: error.code,
          baseURL: original?.baseURL,
          timeoutMs: original?.timeout,
          retryCount: original?._retryCount ?? 0,
          maxNetworkRetries: original?.maxNetworkRetries ?? DEFAULT_NETWORK_RETRIES,
          requestId: meta?.requestId,
          requestAppState: meta?.appStateAtRequest,
          currentAppState,
          msSinceLastAppStateChange: now - lastAppStateChangeAt,
          requestDurationMs: meta ? now - meta.startedAt : undefined,
          ...network,
        }
      });
    }

    return Promise.reject(error);
  }
);
