/**
 * Axios Instance with Interceptors
 * Handles automatic token attachment and 401 error handling
 */

import axios, {
  AxiosError,
  AxiosInstance,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios';
import { API_CONFIG, AUTH_CONFIG } from '@/utils/constants';
import i18n, { currentLanguage } from '@/i18n';

// Import auth service (will be set after initialization to avoid circular dependency)
let getAccessToken: (() => string | null) | null = null;
let getRefreshToken: (() => string | null) | null = null;
let updateAuthTokens:
  | ((tokens: { access?: string | null; refresh?: string | null }) => void)
  | null = null;

export function setAuthTokenGetter(getter: () => string | null) {
  getAccessToken = getter;
}

export function setRefreshTokenGetter(getter: () => string | null) {
  getRefreshToken = getter;
}

export function setAuthTokenUpdater(
  updater: (tokens: { access?: string | null; refresh?: string | null }) => void
) {
  updateAuthTokens = updater;
}

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value?: unknown) => void;
  reject: (reason?: unknown) => void;
}> = [];

const processQueue = (error: Error | null, token: string | null = null) => {
  failedQueue.forEach(prom => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });

  failedQueue = [];
};

// Create axios instance
export const apiClient: AxiosInstance = axios.create({
  baseURL: API_CONFIG.BASE_URL,
  timeout: API_CONFIG.TIMEOUT,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
  xsrfCookieName: 'csrftoken', // Django's default CSRF cookie name
  xsrfHeaderName: 'X-CSRFToken', // Django's expected CSRF header name
});


// Helper function to get CSRF token from cookie
function getCsrfToken(): string | null {
  const name = 'csrftoken';
  const cookieValue = document.cookie
    .split('; ')
    .find(row => row.startsWith(`${name}=`))
    ?.split('=')[1];
  return cookieValue || null;
}

// Request interceptor - Attach access token and CSRF token
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // Let the browser set multipart boundary automatically for FormData.
    if (config.data instanceof FormData && config.headers) {
      delete config.headers['Content-Type'];
    }

    // Server messages (errors, notifications) follow the interface language.
    if (config.headers) config.headers['Accept-Language'] = currentLanguage();

    // Get access token from auth service
    const accessToken = getAccessToken ? getAccessToken() : null;

    if (accessToken && config.headers) {
      config.headers[AUTH_CONFIG.TOKEN_HEADER] =
        `${AUTH_CONFIG.TOKEN_PREFIX} ${accessToken}`;
    } else if (!accessToken && config.url && !config.url.includes('/auth/')) {
      console.warn('⚠️ No access token available for:', config.url);
    }

    // Add CSRF token for unsafe methods (POST, PUT, PATCH, DELETE)
    if (
      config.method &&
      ['post', 'put', 'patch', 'delete'].includes(
        config.method.toLowerCase()
      ) &&
      config.headers
    ) {
      const csrfToken = getCsrfToken();
      if (csrfToken) {
        config.headers['X-CSRFToken'] = csrfToken;
      }
    }

    return config;
  },
  (error: AxiosError) => {
    throw error;
  }
);

/**
 * The server looked at the refresh token and refused it (malformed, expired,
 * revoked): the session is over. Anything else — offline, a timeout on a weak
 * link, a 5xx — says nothing about the session, which must survive it (the
 * POS keeps working offline; the next request online refreshes again).
 */
export function isRefreshRejected(error: unknown): boolean {
  const status = (error as { response?: { status?: number } })?.response?.status;
  return status === 400 || status === 401 || status === 403;
}

// Response interceptor - Handle 401 errors and refresh token
apiClient.interceptors.response.use(
  (response: AxiosResponse) => {
    // Changing one's own password ends every session, this one included; the
    // response carries the fresh tokens this tab continues with.
    if (response.config.url?.includes('/change_password/')) {
      const { access, refresh } = (response.data ?? {}) as {
        access?: string;
        refresh?: string;
      };
      if (access && refresh) updateAuthTokens?.({ access, refresh });
    }
    return response;
  },
  async (error: AxiosError) => {
    const originalRequest = error.config as InternalAxiosRequestConfig & {
      _retry?: boolean;
    };

    // A 401 from these endpoints is terminal: they are credential checks, token
    // operations, or public flows — none has an expired *access* token to
    // refresh. Trying to refresh on a login 401 is pointless (there is no
    // session yet) and, worse, replaces the backend's "invalid credentials"
    // message with a confusing internal "No refresh token available" error.
    // NOTE: authenticated auth routes (/auth/me, /auth/workspaces,
    // /auth/switch-workspace) are intentionally NOT listed — their access-token
    // expiry 401s must still refresh-and-retry.
    const NO_REFRESH_PATHS = [
      '/auth/login/',
      '/auth/refresh/',
      '/auth/verify/',
      '/auth/logout/',
      '/auth/forgot-password/',
      '/auth/reset-password/',
      '/auth/validate-reset-token/',
      '/auth/validate-invitation/',
      '/auth/accept-invitation/',
    ];
    const requestUrl = originalRequest.url ?? '';
    const skipRefresh = NO_REFRESH_PATHS.some(path => requestUrl.includes(path));

    // If error is not 401, the request was already retried, or it targets an
    // endpoint that must not refresh, reject so the caller sees the real error.
    if (
      error.response?.status !== 401 ||
      originalRequest._retry ||
      skipRefresh
    ) {
      throw error;
    }

    // If already refreshing, queue the request
    if (isRefreshing) {
      return new Promise((resolve, reject) => {
        failedQueue.push({ resolve, reject });
      })
        .then(token => {
          if (originalRequest.headers) {
            originalRequest.headers[AUTH_CONFIG.TOKEN_HEADER] =
              `${AUTH_CONFIG.TOKEN_PREFIX} ${token}`;
          }
          return apiClient(originalRequest);
        })
        .catch(err => {
          throw err;
        });
    }

    originalRequest._retry = true;
    isRefreshing = true;
    let hasRefreshToken = false;

    try {
      // Get the refresh token (from memory or localStorage fallback)
      const refreshToken =
        (getRefreshToken ? getRefreshToken() : null) ??
        localStorage.getItem('refresh_token');

      if (!refreshToken) {
        // No session to refresh: shown as "session expired" if it surfaces.
        throw new Error(i18n.t('auth:errors.sessionExpired'));
      }
      hasRefreshToken = true;

      // Attempt to refresh the token - send refresh token in body
      const response = await axios.post(
        `${API_CONFIG.BASE_URL}${AUTH_CONFIG.REFRESH_ENDPOINT}`,
        { refresh: refreshToken }, // Send refresh token in body
        { withCredentials: true, timeout: API_CONFIG.TIMEOUT }
      );

      const { access, refresh } = response.data as {
        access: string;
        refresh?: string;
      };

      updateAuthTokens?.({ access, refresh });

      if (originalRequest.headers) {
        originalRequest.headers[AUTH_CONFIG.TOKEN_HEADER] =
          `${AUTH_CONFIG.TOKEN_PREFIX} ${access}`;
      }

      // Process queued requests
      processQueue(null, access);

      // Retry original request
      return apiClient(originalRequest);
    } catch (refreshError) {
      processQueue(refreshError as Error, null);

      // Only a refused (or missing) refresh token ends the session. On a
      // network failure the request just fails and the user stays signed in.
      if (!hasRefreshToken || isRefreshRejected(refreshError)) {
        localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY);
        localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN);
        updateAuthTokens?.({ access: null, refresh: null });

        if (globalThis.location.pathname !== '/login') {
          globalThis.location.href = '/login';
        }
      }

      throw refreshError;
    } finally {
      isRefreshing = false;
    }
  }
);

export default apiClient;
