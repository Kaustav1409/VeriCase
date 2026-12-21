import crypto from 'node:crypto';
import { z } from 'zod';

const UuidSchema = z.string().uuid();
const ALLOWED_EXT_RE = /^\.(pdf|txt|log|md)$/;
// Strict single filename segment: no slashes, no backslashes, no NUL, no leading dot-only traversal
const SAFE_SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Builds a case-isolated storage key: `cases/<case_id>/<uuid><ext>`.
 */
export function buildCaseStorageKey(caseId: string, extension: string): string {
  if (!UuidSchema.safeParse(caseId).success) {
    throw new Error('Invalid caseId for storage key generation.');
  }
  const normalizedExt = extension.toLowerCase();
  if (!ALLOWED_EXT_RE.test(normalizedExt)) {
    throw new Error('Invalid extension for storage key generation.');
  }
  return `cases/${caseId}/${crypto.randomUUID()}${normalizedExt}`;
}

/**
 * Validates a storage key for both:
 * 1. New case-prefixed keys: `cases/<uuid>/<safe-filename>`
 * 2. Backward-compatible legacy flat keys: `<safe-filename>` (e.g. `<uuid>.pdf`)
 *
 * Strictly rejects path traversal (`..`), backslashes, NUL bytes, leading/trailing slashes,
 * drive-letter prefixes, and arbitrary nested paths.
 */
export function isValidStorageKey(key: string): boolean {
  if (
    !key ||
    key.length > 300 ||
    key.includes('\0') ||
    key.includes('\\') ||
    key.includes('..') ||
    key.startsWith('/') ||
    key.endsWith('/') ||
    key.includes(':')
  ) {
    return false;
  }

  const parts = key.split('/');

  // Legacy flat key: `<safe-filename>`
  if (parts.length === 1) {
    return SAFE_SEGMENT_RE.test(parts[0]);
  }

  // Case-prefixed key: `cases/<uuid>/<safe-filename>`
  if (parts.length === 3 && parts[0] === 'cases') {
    return UuidSchema.safeParse(parts[1]).success && SAFE_SEGMENT_RE.test(parts[2]);
  }

  return false;
}

/**
 * Verifies that a valid storage key is permitted for `caseId`:
 * - Case-prefixed keys (`cases/<keyCaseId>/<file>`) MUST match `caseId`.
 * - Legacy flat keys (`<file>`) are allowed (DB `WHERE case_id = $1` enforces ownership).
 */
export function isStorageKeyOwnedByCase(key: string, caseId: string): boolean {
  if (!isValidStorageKey(key)) {
    return false;
  }
  const parts = key.split('/');
  if (parts.length === 3 && parts[0] === 'cases') {
    return parts[1] === caseId;
  }
  return true;
}
