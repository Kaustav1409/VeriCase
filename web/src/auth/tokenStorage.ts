/**
 * Session token storage for VeriCase's cross-origin Bearer-token architecture.
 *
 * Strategy: in-memory primary cache mirrored to tab-scoped `window.sessionStorage`.
 * - Never stores passwords or cached user profiles (identity is always restored via GET /auth/me).
 * - Never uses `localStorage` (limits persistence to the active browser tab).
 * - Never logs or exposes token values.
 */
const SESSION_TOKEN_KEY = 'vericase.session.token';

let memoryToken: string | null = null;

export function getAuthToken(): string | null {
  if (memoryToken) {
    return memoryToken;
  }
  try {
    const stored = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (stored && stored.trim().length > 0) {
      memoryToken = stored.trim();
      return memoryToken;
    }
  } catch {
    // Ignore storage access errors (e.g., restricted browser contexts)
  }
  return null;
}

export function setAuthToken(token: string): void {
  const trimmed = token.trim();
  if (!trimmed) {
    clearAuthToken();
    return;
  }
  memoryToken = trimmed;
  try {
    window.sessionStorage.setItem(SESSION_TOKEN_KEY, trimmed);
  } catch {
    // Fall back to in-memory token if sessionStorage is unavailable
  }
}

export function clearAuthToken(): void {
  memoryToken = null;
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Ignore storage access errors
  }
}

const USER_INVESTIGATION_KEY_PREFIXES = ['vericase_notes_', 'vericase_board_'] as const;

/**
 * Application-level cleanup of user-specific investigative notes and board annotations
 * persisted in tab-scoped `window.sessionStorage` (M-01).
 * Leaves unrelated storage keys untouched and never logs stored contents.
 */
export function clearUserInvestigationStorage(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && USER_INVESTIGATION_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted browser contexts
  }
}
