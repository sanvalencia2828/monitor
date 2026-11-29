// Shared request checks for the Vite dev server (before the proxy adds the key) and the backend.
export const VITE_PORT = 5173;
export const BACKEND_PORT = 8787;
export const APP_ORIGIN = `http://127.0.0.1:${VITE_PORT}`;

type Headers = Record<string, string | string[] | undefined>;

/** Returns a reason to reject, or '' if the request may pass. */
export function guard(method: string | undefined, h: Headers, expectedHost: string): string {
  if (h.host !== expectedHost) return 'bad host';
  const origin = h.origin;
  if (origin !== undefined && origin !== APP_ORIGIN) return 'bad origin';
  const site = h['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return 'cross-site';
  if (method === 'GET') return '';
  if (method !== 'POST') return 'method not allowed';
  if (origin !== APP_ORIGIN) return 'origin required';
  if (!/^application\/json(\s*;|$)/i.test(String(h['content-type'] ?? ''))) return 'json required';
  return '';
}
