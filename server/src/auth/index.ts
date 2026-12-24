export { createRequireAuthMiddleware, type RequireAuthOptions } from './middleware.js';
export {
  hashPassword,
  SCRYPT_KEYLEN,
  SCRYPT_N,
  SCRYPT_P,
  SCRYPT_R,
  SCRYPT_SALT_BYTES,
  verifyPassword,
} from './password.js';
export { AuthRepository, type ActiveSessionLookup } from './repository.js';
export { createAuthRouter, type AuthRouterDeps } from './routes.js';
export {
  extractBearerToken,
  generateSessionToken,
  hashSessionToken,
  normalizeEmail,
} from './tokens.js';
export type { AuthenticatedRequest, AuthUser, SessionRow, UserRow, UserStatus } from './types.js';
