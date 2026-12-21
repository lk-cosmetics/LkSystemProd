/**
 * Application constants
 */

// API Configuration
export const API_CONFIG = {
  BASE_URL:
    (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
    '', // Empty string = use relative URLs (http://localhost/api/...) in Docker
  // 30s: list/summary endpoints can legitimately take a while when gunicorn
  // workers are busy with outbound WooCommerce/delivery calls; 10s produced
  // spurious "timeout of 10000ms exceeded" failures on the orders dashboard.
  TIMEOUT: 30000,
  RETRY_ATTEMPTS: 3,
} as const;

/** `page_size` that loads a whole list: the API's maximum (it sends 20 rows by default). */
export const ALL_ROWS = 500;

// Auth Configuration
export const AUTH_CONFIG = {
  LOGIN_ENDPOINT: '/api/v1/auth/login/',
  REFRESH_ENDPOINT: '/api/v1/auth/refresh/',
  LOGOUT_ENDPOINT: '/api/v1/auth/logout/',
  FORGOT_PASSWORD_ENDPOINT: '/api/v1/auth/forgot-password/',
  VALIDATE_RESET_TOKEN_ENDPOINT: '/api/v1/auth/validate-reset-token/',
  RESET_PASSWORD_ENDPOINT: '/api/v1/auth/reset-password/',
  COMPANY_ENDPOINT: '/api/v1/company/',
  BRAND_ENDPOINT: '/api/v1/brands/',
  SALES_CHANNEL_ENDPOINT: '/api/v1/sales-channels/',
  USER_ENDPOINT: '/api/v1/users/',
  PROFILE_ENDPOINT: '/api/v1/users/profiles/',
  STORAGE_KEY: {
    // Refresh token (also kept in memory); revoked on the server at logout
    REFRESH_TOKEN: 'refresh_token',
    // LocalStorage (non-sensitive UI data)
    USER_DISPLAY: 'user_display', // Name, avatar for navbar
    LANGUAGE: 'language', // fr | en — see src/i18n
  },
  TOKEN_HEADER: 'Authorization',
  TOKEN_PREFIX: 'Bearer',
} as const;

