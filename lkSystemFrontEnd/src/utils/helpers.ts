/**
 * Common utility functions
 */

import { API_CONFIG } from './constants';

/**
 * Gets the full URL for a media/image file from the backend.
 *
 * Handles:
 * - null / undefined / empty → returns undefined (no image)
 * - data: URIs → returned as-is (local previews)
 * - Absolute external URLs (https://cdn.example.com/…) → returned as-is
 * - Absolute URLs pointing at the current origin → returned as-is
 * - Absolute URLs with stale/internal hosts (e.g. http://backend:8000/media/…)
 *   → stripped to a relative path so the current origin serves them
 * - Relative paths (/media/…) → prepended with API base URL
 */
export function getMediaUrl(
  url: string | null | undefined
): string | undefined {
  if (!url) return undefined;

  // data: URIs (local file previews) — pass through
  if (url.startsWith('data:')) return url;

  // Strip stale absolute URLs that contain a /media/ path back to the
  // relative path.  This handles URLs stored in the DB with a host that no
  // longer matches (e.g. http://backend:8000/media/products/abc.jpg or
  // http://localhost:8000/media/products/abc.jpg when the app now runs on
  // a different port).
  if (url.startsWith('http://') || url.startsWith('https://')) {
    const mediaIdx = url.indexOf('/media/');
    if (mediaIdx !== -1) {
      // Turn it into a relative path that the current origin can serve
      url = url.substring(mediaIdx); // e.g. /media/products/abc.jpg
    } else {
      // External URL (WooCommerce / WordPress images) — proxy through
      // our own Nginx to avoid CORS, hotlink-blocking, and mixed-content
      // issues.  The proxy rewrites:
      //   https://therapybylk.com/wp-content/uploads/2024/11/img.png
      //   → /wp-proxy/wp-content/uploads/2024/11/img.png
      try {
        const parsed = new URL(url);
        // Only proxy known WordPress/WooCommerce image paths
        if (parsed.pathname.includes('/wp-content/uploads/')) {
          return `/wp-proxy${parsed.pathname}`;
        }
      } catch {
        // Malformed URL — fall through to relative handling
      }
      // Other external URLs — return as-is
      return url;
    }
  }

  // Relative URL — prepend API base URL
  const baseUrl = API_CONFIG.BASE_URL.endsWith('/')
    ? API_CONFIG.BASE_URL.slice(0, -1)
    : API_CONFIG.BASE_URL;

  const mediaPath = url.startsWith('/') ? url : `/${url}`;

  return `${baseUrl}${mediaPath}`;
}

/** Widths nginx makes resized copies at (``/thumb/`` in nginx.conf). */
const THUMBNAIL_WIDTHS = [160, 320, 640] as const;

/** Same-origin pictures nginx can resize: public media and the WordPress proxy. */
const RESIZABLE_PATH = /^\/(?:media\/(?!private\/)|wp-proxy\/)/;

/**
 * URL of a resized copy of a picture shown ``cssWidth`` pixels wide (card,
 * list row, cart line). nginx makes it once and caches it: a 1 MB product
 * photo becomes 15–40 KB, which is what keeps pages quick on a weak
 * connection. Pictures nginx cannot resize, displays wider than the largest
 * copy, and the dev server (no nginx) get the normal URL from getMediaUrl.
 */
export function getThumbnailUrl(
  url: string | null | undefined,
  cssWidth: number
): string | undefined {
  const full = getMediaUrl(url);
  if (!full || !import.meta.env.PROD || !RESIZABLE_PATH.test(full)) return full;

  // Twice the CSS width is sharp on any screen; phones (3x) would otherwise
  // skip the copies and download the full photo.
  const pixelRatio = Math.min(globalThis.devicePixelRatio || 1, 2);
  const width = THUMBNAIL_WIDTHS.find(w => w >= cssWidth * pixelRatio);
  return width ? `/thumb/${width}${full}` : full;
}
