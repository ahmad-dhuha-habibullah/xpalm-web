export const API_BASE =
  typeof window !== 'undefined' && window.__TAURI_INTERNALS__
    ? 'http://127.0.0.1:8088'
    : '';

export function apiUrl(path) {
  return `${API_BASE}${path}`;
}
