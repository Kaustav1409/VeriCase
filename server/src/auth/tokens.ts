import crypto from 'node:crypto';

const SESSION_TOKEN_BYTES = 32; // 256 bits of cryptographic entropy

/**
 * Generates a cryptographically secure random opaque session token (base64url).
 * Never stored in plaintext in PostgreSQL — only its SHA-256 hash is persisted.
 */
export function generateSessionToken(): string {
  return crypto.randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

/**
 * Returns the 64-character lowercase hex SHA-256 hash of an opaque session token.
 */
export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Extracts a Bearer token from an HTTP Authorization header.
 * Returns null if header is missing, malformed, or empty.
 */
export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+([A-Za-z0-9\-_~+/=]{16,512})$/.exec(authHeader.trim());
  return match ? match[1] : null;
}

/**
 * Normalizes an email address consistently for uniqueness and lookup.
 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}
