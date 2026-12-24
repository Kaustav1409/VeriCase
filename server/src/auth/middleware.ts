import type { NextFunction, RequestHandler, Response } from 'express';
import type { AuthRepository } from './repository.js';
import { extractBearerToken, hashSessionToken } from './tokens.js';
import type { AuthenticatedRequest } from './types.js';

export interface RequireAuthOptions {
  nowFn?: () => number;
}

/**
 * Reusable Express middleware validating `Authorization: Bearer <token>`.
 * - Hashes token via SHA-256 before session lookup.
 * - Rejects missing, malformed, expired, or revoked sessions with HTTP 401.
 * - Attaches server-verified `req.authUser` and `req.authSessionId`.
 * - Never trusts user_id from request bodies, query params, or headers.
 */
export function createRequireAuthMiddleware(
  authRepo: AuthRepository,
  options: RequireAuthOptions = {},
): RequestHandler {
  const nowFn = options.nowFn ?? Date.now;

  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (!token) {
        res.status(401).json({
          error_id: 'ERR-AUTH-REQUIRED',
          message: 'Authentication required. Please sign in.',
        });
        return;
      }

      const tokenHash = hashSessionToken(token);
      const active = await authRepo.findActiveSessionWithUser(tokenHash, new Date(nowFn()));
      if (!active) {
        res.status(401).json({
          error_id: 'ERR-AUTH-REQUIRED',
          message: 'Session is invalid, expired, or revoked. Please sign in again.',
        });
        return;
      }

      req.authUser = active.user;
      req.authSessionId = active.sessionId;
      // Best-effort last_used_at update; never fail request on touch error
      void authRepo.touchSession(active.sessionId).catch(() => undefined);
      next();
    } catch (err) {
      next(err);
    }
  };
}
