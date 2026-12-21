/**
 * Authentication Service
 * The access token lives in memory only; the refresh token in memory and in
 * localStorage (so a session survives a page reload). Logout revokes the
 * refresh token on the server.
 */

import {
  apiClient,
  isRefreshRejected,
  setAuthTokenGetter,
  setAuthTokenUpdater,
  setRefreshTokenGetter,
} from './axios';
import type {
  LoginRequest,
  LoginResponse,
  TokenRefreshResponse,
  User,
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  ValidateResetTokenRequest,
  ValidateResetTokenResponse,
  ResetPasswordRequest,
  ResetPasswordResponse,
} from '@/types';
import { AUTH_CONFIG } from '@/utils/constants';
import i18n from '@/i18n';

// In-memory storage for tokens (most secure - cleared on page close)
let accessTokenMemory: string | null = null;
let refreshTokenMemory: string | null = null;

/**
 * The message for a request the server refused because of too many attempts
 * (429), or ``null`` for any other error. Says how long to wait when the
 * server tells (``Retry-After``, in seconds).
 */
export function tooManyAttemptsMessage(error: unknown): string | null {
  const response = (
    error as { response?: { status?: number; headers?: Record<string, unknown> } }
  )?.response;
  if (response?.status !== 429) return null;
  const seconds = Number(response.headers?.['retry-after']);
  return Number.isFinite(seconds) && seconds > 0
    ? i18n.t('auth:errors.tooManyAttempts', { count: Math.ceil(seconds / 60) })
    : i18n.t('auth:errors.tooManyAttemptsLater');
}

class AuthService {
  /**
   * Login user with matricule and password
   */
  async login(credentials: LoginRequest): Promise<LoginResponse> {
    try {

      const response = await apiClient.post<LoginResponse>(
        AUTH_CONFIG.LOGIN_ENDPOINT,
        credentials,
        {
          withCredentials: true,
        }
      );


      // Store access token in memory (most secure)
      if (response.data.access) {
        accessTokenMemory = response.data.access;
      }

      // Store refresh token in memory and localStorage (persists across page refreshes)
      if (response.data.refresh) {
        refreshTokenMemory = response.data.refresh;
        localStorage.setItem(
          AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN,
          response.data.refresh
        );
      }

      // Store user display data in localStorage (non-sensitive)
      if (response.data.user) {
        // Transform backend user data
        const user = response.data.user;
        const [firstName, ...lastNameParts] = (user.full_name || '').split(' ');
        const lastName = lastNameParts.join(' ');

        // Transform role string to roles array for frontend compatibility.
        // Prefer the backend RBAC role list when it is present.
        const transformedUser = {
          ...user,
          roles: user.roles ?? (user.role ? [user.role] : []),
          firstName: firstName || '',
          lastName: lastName || '',
        };

        // Update the response with transformed user
        response.data.user = transformedUser;

        const userDisplay = {
          id: user.id,
          matricule: user.matricule,
          firstName: firstName || '',
          lastName: lastName || '',
          email: user.email,
          full_name: user.full_name,
          role: user.role,
          roles: user.roles ?? (user.role ? [user.role] : []),
          permissions: user.permissions ?? [],
          hidden_pages: user.hidden_pages ?? [],
          is_superuser: user.is_superuser ?? false,
          can_switch_brands: user.can_switch_brands,
          company_id: user.company_id,
          company_name: user.company_name ?? null,
          current_brand_id: user.current_brand_id ?? null,
          allowed_brand_ids: user.allowed_brand_ids,
          language: user.language,
        };
        localStorage.setItem(
          AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY,
          JSON.stringify(userDisplay)
        );
      }

      return response.data;
    } catch (error) {
      console.error('❌ Login error:', error);

      if (error && typeof error === 'object' && 'response' in error) {
        const axiosError = error as {
          response?: {
            data?: { detail?: string; message?: string };
            status?: number;
          };
          message?: string;
        };

        if (!axiosError.response) {
          throw new Error(i18n.t('auth:errors.cannotConnect'));
        }

        const limited = tooManyAttemptsMessage(error);
        if (limited) throw new Error(limited);

        // A 401 on login always means the matricule/password pair was rejected
        // (SimpleJWT returns the same generic "No active account…" detail for a
        // wrong password, a wrong matricule, or an inactive account). Show one
        // clear message instead of the backend's technical wording — and never
        // reveal which half was wrong.
        if (axiosError.response.status === 401) {
          throw new Error(i18n.t('auth:errors.badCredentials'));
        }

        throw new Error(
          axiosError.response?.data?.detail ||
            axiosError.response?.data?.message ||
            i18n.t('auth:errors.loginFailed')
        );
      }

      const err = error as Error;
      throw new Error(err.message || i18n.t('auth:errors.network'));
    }
  }

  /**
   * Switch the active workspace (company and/or brand).
   *
   * The backend validates the target, then returns a fresh JWT pair whose
   * claims reflect the new workspace plus the updated user payload. We store
   * the new tokens exactly like login and persist the refreshed user so the
   * change survives a page refresh. The caller is responsible for purging the
   * React Query cache so no stale data from the previous workspace lingers.
   */
  async switchWorkspace(body: {
    company_id?: number | null;
    brand_id?: number | null;
  }): Promise<User> {
    const response = await apiClient.post(
      '/api/v1/auth/switch-workspace/',
      body,
      { withCredentials: true }
    );
    const data = response.data;

    if (data.access) {
      accessTokenMemory = data.access;
    }
    if (data.refresh) {
      refreshTokenMemory = data.refresh;
      localStorage.setItem(
        AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN,
        data.refresh
      );
    }

    return this.mapAndStoreUser(data.user);
  }

  /**
   * Map a backend identity payload to the frontend ``User`` shape and persist
   * the non-sensitive display copy (so it survives a page refresh). Shared by
   * the workspace switch and the live identity refresh.
   */
  private mapAndStoreUser(user: User): User {
    const [firstName, ...lastNameParts] = (user.full_name || '').split(' ');
    const lastName = lastNameParts.join(' ');
    const roles = user.roles ?? (user.role ? [user.role] : []);
    const transformedUser: User = {
      ...user,
      roles,
      firstName: firstName || '',
      lastName: lastName || '',
    };
    localStorage.setItem(
      AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY,
      JSON.stringify({
        id: user.id,
        matricule: user.matricule,
        firstName: firstName || '',
        lastName: lastName || '',
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        roles,
        permissions: user.permissions ?? [],
        hidden_pages: user.hidden_pages ?? [],
        is_superuser: user.is_superuser ?? false,
        can_switch_brands: user.can_switch_brands,
        company_id: user.company_id,
        company_name: user.company_name ?? null,
        current_brand_id: user.current_brand_id ?? null,
        allowed_brand_ids: user.allowed_brand_ids,
        language: user.language,
      }),
    );
    return transformedUser;
  }

  /**
   * Fetch the caller's identity with permissions recomputed live on the server
   * and refresh the persisted user. Lets an admin's role/permission change take
   * effect in the UI without a logout/login.
   */
  async refreshIdentity(): Promise<User> {
    const { data } = await apiClient.get<{ user: User }>('/api/v1/auth/me/');
    return this.mapAndStoreUser(data.user);
  }

  /** Save the interface language on the account (only the caller's own). */
  async updateMyLanguage(language: 'fr' | 'en'): Promise<User> {
    const { data } = await apiClient.patch<{ user: User }>('/api/v1/auth/me/', { language });
    return this.mapAndStoreUser(data.user);
  }

  /**
   * Logout user and clear stored data
   */
  logout(): void {
    // Read before clearing: the server revokes this refresh token, so a copy
    // left behind (or stolen) can no longer open a session.
    const refresh =
      refreshTokenMemory ??
      localStorage.getItem(AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN);

    // Clear in-memory tokens
    accessTokenMemory = null;
    refreshTokenMemory = null;

    // Clear localStorage
    localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY);
    localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN);

    // Works without a valid access token; never blocks the local logout.
    if (refresh) {
      apiClient
        .post(AUTH_CONFIG.LOGOUT_ENDPOINT, { refresh })
        .catch((err: unknown) => console.error('Logout error:', err));
    }
  }

  /**
   * Request password reset email
   */
  async forgotPassword(
    data: ForgotPasswordRequest
  ): Promise<ForgotPasswordResponse> {
    try {

      const response = await apiClient.post<ForgotPasswordResponse>(
        AUTH_CONFIG.FORGOT_PASSWORD_ENDPOINT,
        data
      );

      return response.data;
    } catch (error) {
      console.error('❌ Forgot password error:', error);

      if (error && typeof error === 'object' && 'response' in error) {
        const axiosError = error as {
          response?: {
            data?: { detail?: string; message?: string };
            status?: number;
          };
        };

        throw new Error(
          tooManyAttemptsMessage(error) ||
            axiosError.response?.data?.detail ||
            axiosError.response?.data?.message ||
            i18n.t('auth:errors.resetEmailFailed')
        );
      }

      throw new Error(i18n.t('auth:errors.network'));
    }
  }

  /**
   * Validate password reset token
   */
  async validateResetToken(
    data: ValidateResetTokenRequest
  ): Promise<ValidateResetTokenResponse> {
    try {

      const response = await apiClient.post<ValidateResetTokenResponse>(
        AUTH_CONFIG.VALIDATE_RESET_TOKEN_ENDPOINT,
        data
      );

      return response.data;
    } catch (error) {
      console.error('❌ Token validation error:', error);

      if (error && typeof error === 'object' && 'response' in error) {
        const axiosError = error as {
          response?: {
            data?: { detail?: string; message?: string; valid?: boolean };
            status?: number;
          };
        };

        // Return invalid token response instead of throwing
        return {
          valid: false,
          message:
            tooManyAttemptsMessage(error) ||
            axiosError.response?.data?.detail ||
            axiosError.response?.data?.message ||
            i18n.t('auth:errors.invalidToken'),
        };
      }

      return {
        valid: false,
        message: i18n.t('auth:errors.network'),
      };
    }
  }

  /**
   * Reset password with token
   */
  async resetPassword(
    data: ResetPasswordRequest
  ): Promise<ResetPasswordResponse> {
    try {

      const response = await apiClient.post<ResetPasswordResponse>(
        AUTH_CONFIG.RESET_PASSWORD_ENDPOINT,
        data
      );

      return response.data;
    } catch (error) {
      console.error('❌ Reset password error:', error);

      if (error && typeof error === 'object' && 'response' in error) {
        const axiosError = error as {
          response?: {
            data?: {
              detail?: string;
              message?: string;
              error?: string;
              new_password?: string[];
              password?: string[];
              token?: string[];
            };
            status?: number;
          };
        };

        // Log the full error response for debugging
        console.error('Backend error response:', axiosError.response?.data);

        // Handle different error formats from backend
        const errorData = axiosError.response?.data;
        let errorMessage = i18n.t('auth:errors.resetFailed');
        const limited = tooManyAttemptsMessage(error);

        if (limited) {
          errorMessage = limited;
        } else if (errorData) {
          if (errorData.detail) {
            errorMessage = errorData.detail;
          } else if (errorData.message) {
            errorMessage = errorData.message;
          } else if (errorData.error) {
            errorMessage = errorData.error;
          } else if (
            errorData.new_password &&
            Array.isArray(errorData.new_password)
          ) {
            errorMessage = errorData.new_password.join(' ');
          } else if (errorData.password && Array.isArray(errorData.password)) {
            errorMessage = errorData.password.join(' ');
          } else if (errorData.token && Array.isArray(errorData.token)) {
            // Invalid / expired / used link: one message for every case.
            errorMessage = errorData.token.join(' ');
          } else if (typeof errorData === 'object') {
            // Try to extract first error from object
            const firstKey = Object.keys(errorData)[0];
            const firstValue = errorData[firstKey as keyof typeof errorData];
            if (Array.isArray(firstValue)) {
              errorMessage = `${firstKey}: ${firstValue.join(' ')}`;
            } else if (typeof firstValue === 'string') {
              errorMessage = firstValue;
            }
          }
        }

        throw new Error(errorMessage);
      }

      throw new Error(i18n.t('auth:errors.network'));
    }
  }

  /**
   * Refresh the access token with the stored refresh token
   */
  async refreshToken(): Promise<string> {
    try {
      // Load refresh token from localStorage if not in memory (e.g. after page refresh)
      if (!refreshTokenMemory) {
        refreshTokenMemory = localStorage.getItem(
          AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN
        );
      }

      if (!refreshTokenMemory) {
        // No session to refresh: shown as "session expired" if it surfaces.
        throw new Error(i18n.t('auth:errors.sessionExpired'));
      }


      // Send refresh token in request body
      const response = await apiClient.post<TokenRefreshResponse>(
        AUTH_CONFIG.REFRESH_ENDPOINT,
        { refresh: refreshTokenMemory }, // Send refresh token in body
        { withCredentials: true }
      );


      // Store new access token in memory
      accessTokenMemory = response.data.access;

      // If backend returns a rotated refresh token, update both memory and localStorage
      if (response.data.refresh) {
        refreshTokenMemory = response.data.refresh;
        localStorage.setItem(
          AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN,
          response.data.refresh
        );
      }

      return response.data.access;
    } catch (error) {
      // End the session only when there is none to refresh or the server
      // refused the token. A network failure (offline cold start, timeout on a
      // weak link) keeps it — see initializeAuth.
      if (!refreshTokenMemory || isRefreshRejected(error)) {
        this.logout();
      }
      throw error;
    }
  }

  /**
   * Get stored user display data (non-sensitive)
   */
  getStoredUser(): User | null {
    try {
      const userStr = localStorage.getItem(
        AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY
      );
      if (!userStr) return null;

      const userData = JSON.parse(userStr) as {
        role?: string;
        roles?: string[];
        permissions?: string[];
        hidden_pages?: string[];
      };
      // Transform role string to roles array for consistency
      return {
        ...userData,
        roles: userData.roles ?? (userData.role ? [userData.role] : []),
        permissions: userData.permissions ?? [],
        hidden_pages: userData.hidden_pages ?? [],
      } as User;
    } catch {
      return null;
    }
  }

  /**
   * Get stored access token from memory
   */
  getStoredAccessToken(): string | null {
    return accessTokenMemory;
  }

  /**
   * Get stored refresh token from memory
   */
  getStoredRefreshToken(): string | null {
    return refreshTokenMemory;
  }

  /**
   * Check if user is authenticated
   */
  isAuthenticated(): boolean {
    // Check if we have access token in memory OR user display data
    // If user display exists, we can try to refresh the access token
    const hasAccessToken = !!accessTokenMemory;
    const hasUserData = !!localStorage.getItem(
      AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY
    );
    return hasAccessToken || hasUserData;
  }

  /**
   * Initialize auth state from cookies (on app load)
   */
  async initializeAuth(): Promise<void> {
    try {
      // Check if we have user data (means user was logged in)
      const userData = localStorage.getItem(
        AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY
      );

      if (userData && !accessTokenMemory) {
        // Try to refresh the access token with the stored refresh token
        try {
          await this.refreshToken();
        } catch (err) {
          // Only a real auth rejection (refresh token invalid/expired) ends the
          // session. A NETWORK failure (offline / server unreachable) must NOT
          // wipe it — the PWA keeps the cashier logged in for offline cold
          // starts, and a fresh access token is minted on reconnect (or the
          // next online 401). The axios interceptor already lets offline
          // requests reject without redirecting, so nothing breaks meanwhile.
          const status = (err as { response?: { status?: number } })?.response?.status;
          if (status === 401 || status === 403) {
            console.warn('⚠️ Refresh token rejected during init — ending session');
            localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY);
            accessTokenMemory = null;
            refreshTokenMemory = null;
          } else {
            console.warn(
              '⚠️ Token refresh failed (offline/unreachable) — keeping session for offline use',
            );
          }
        }
      }
    } catch (error) {
      console.error('Failed to initialize auth:', error);
      // Don't call logout here - just clear the data silently
      localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY);
      accessTokenMemory = null;
      refreshTokenMemory = null;
    }
  }
}

// Export singleton instance
export const authService = new AuthService();

// Set up token getters for axios interceptor
setAuthTokenGetter(() => authService.getStoredAccessToken());
setRefreshTokenGetter(() => authService.getStoredRefreshToken());
setAuthTokenUpdater(({ access, refresh }) => {
  if (access !== undefined) {
    accessTokenMemory = access;
  }

  if (refresh !== undefined) {
    refreshTokenMemory = refresh;
    if (refresh) {
      localStorage.setItem(AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN, refresh);
    } else {
      localStorage.removeItem(AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN);
    }
  }
});

export default authService;
