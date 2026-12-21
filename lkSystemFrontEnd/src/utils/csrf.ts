/**
 * CSRF Token Management
 * Fetches and manages Django CSRF tokens
 */

import { API_CONFIG } from './constants';

/**
 * Fetch CSRF token from Django backend
 * Call this on app initialization
 */
export async function fetchCsrfToken(): Promise<void> {
  try {
    // Django view that sets the csrftoken cookie
    const response = await fetch(`${API_CONFIG.BASE_URL}/api/v1/csrf/`, {
      method: 'GET',
      credentials: 'include', // Important: allows cookies
    });

    if (!response.ok) {
      console.warn('⚠️ Failed to fetch CSRF token:', response.status);
    }
  } catch (error) {
    console.error('❌ Error fetching CSRF token:', error);
  }
}

