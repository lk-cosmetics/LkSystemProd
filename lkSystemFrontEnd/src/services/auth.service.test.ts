import type { AxiosAdapter } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLanguage } from '@/i18n';
import { AUTH_CONFIG } from '@/utils/constants';
import { authService, tooManyAttemptsMessage } from './auth.service';
import { apiClient } from './axios';

const REFRESH_KEY = AUTH_CONFIG.STORAGE_KEY.REFRESH_TOKEN;

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  applyLanguage('fr');
});

describe('tooManyAttemptsMessage', () => {
  const refused = (headers: Record<string, string> = {}) => ({ response: { status: 429, headers } });

  it('ignores anything but a 429', () => {
    expect(tooManyAttemptsMessage({ response: { status: 400 } })).toBeNull();
    expect(tooManyAttemptsMessage(new Error('offline'))).toBeNull();
  });

  it('says how long to wait, in minutes', () => {
    applyLanguage('en');
    expect(tooManyAttemptsMessage(refused({ 'retry-after': '3600' }))).toBe(
      'Too many attempts. Please try again in 60 minutes.',
    );
    expect(tooManyAttemptsMessage(refused({ 'retry-after': '42' }))).toBe(
      'Too many attempts. Please try again in 1 minute.',
    );
    applyLanguage('fr');
    expect(tooManyAttemptsMessage(refused({ 'retry-after': '120' }))).toBe(
      'Trop de tentatives. Réessayez dans 2 minutes.',
    );
  });

  it('falls back to a general message when the wait is unknown', () => {
    applyLanguage('en');
    expect(tooManyAttemptsMessage(refused())).toBe(
      'Too many attempts. Please wait a moment and try again.',
    );
  });
});

describe('logout', () => {
  it('sends the refresh token to be revoked, then forgets it', () => {
    localStorage.setItem(REFRESH_KEY, 'refresh-1');
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });

    authService.logout();

    expect(post).toHaveBeenCalledWith(AUTH_CONFIG.LOGOUT_ENDPOINT, { refresh: 'refresh-1' });
    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
    expect(authService.getStoredRefreshToken()).toBeNull();
  });

  it('calls nobody when there is no session', () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
    authService.logout();
    expect(post).not.toHaveBeenCalled();
  });
});

describe('own password change', () => {
  const answering = (data: unknown): AxiosAdapter => config =>
    Promise.resolve({ data, status: 200, statusText: 'OK', headers: {}, config });

  it('continues the session with the tokens of the response', async () => {
    await apiClient.post('/api/v1/users/7/change_password/', {}, {
      adapter: answering({ detail: 'ok', access: 'access-2', refresh: 'refresh-2' }),
    });

    expect(authService.getStoredAccessToken()).toBe('access-2');
    expect(authService.getStoredRefreshToken()).toBe('refresh-2');
    expect(localStorage.getItem(REFRESH_KEY)).toBe('refresh-2');
  });

  it('leaves the tokens alone when an admin changes someone else’s password', async () => {
    localStorage.setItem(REFRESH_KEY, 'mine');
    await apiClient.post('/api/v1/users/8/change_password/', {}, {
      adapter: answering({ detail: 'ok', changed_by: 'admin' }),
    });
    expect(localStorage.getItem(REFRESH_KEY)).toBe('mine');
  });
});

describe('token refresh on a weak connection', () => {
  const USER_KEY = AUTH_CONFIG.STORAGE_KEY.USER_DISPLAY;

  beforeEach(() => {
    // The service keeps tokens in memory: start each case signed out.
    vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
    authService.logout();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('keeps the session when the network fails (offline, timeout)', async () => {
    localStorage.setItem(REFRESH_KEY, 'refresh-offline');
    localStorage.setItem(USER_KEY, '{"id":1}');
    vi.spyOn(apiClient, 'post').mockRejectedValue(
      Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }),
    );

    await authService.initializeAuth();

    expect(localStorage.getItem(REFRESH_KEY)).toBe('refresh-offline');
    expect(localStorage.getItem(USER_KEY)).toBe('{"id":1}');
    expect(authService.getStoredRefreshToken()).toBe('refresh-offline');
  });

  it('keeps the session when the server is briefly down (5xx)', async () => {
    localStorage.setItem(REFRESH_KEY, 'refresh-5xx');
    vi.spyOn(apiClient, 'post').mockRejectedValue({ response: { status: 502 } });

    await expect(authService.refreshToken()).rejects.toBeTruthy();
    expect(localStorage.getItem(REFRESH_KEY)).toBe('refresh-5xx');
  });

  it('ends the session when the server refuses the refresh token', async () => {
    localStorage.setItem(REFRESH_KEY, 'refresh-revoked');
    localStorage.setItem(USER_KEY, '{"id":1}');
    vi.spyOn(apiClient, 'post').mockImplementation((url: string) =>
      url === AUTH_CONFIG.REFRESH_ENDPOINT
        ? Promise.reject(Object.assign(new Error('Unauthorized'), { response: { status: 401 } }))
        : Promise.resolve({ data: {} }),
    );

    await authService.initializeAuth();

    expect(localStorage.getItem(REFRESH_KEY)).toBeNull();
    expect(localStorage.getItem(USER_KEY)).toBeNull();
  });
});
