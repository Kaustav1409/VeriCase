import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { hashPassword, verifyDummyPassword, verifyPassword } from './password.js';
import type { AuthRepository } from './repository.js';
import { extractBearerToken, generateSessionToken, hashSessionToken, normalizeEmail } from './tokens.js';
import type { AuthenticatedRequest } from './types.js';

const RegisterSchema = z
  .object({
    display_name: z.string().trim().min(2, 'Display name must be 2 to 120 characters').max(120).optional(),
    name: z.string().trim().min(2, 'Display name must be 2 to 120 characters').max(120).optional(),
    email: z.string().trim().email('Please provide a valid email address.').max(320),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters long.')
      .max(128, 'Password must be at most 128 characters long.')
      .refine((val) => /[A-Za-z]/.test(val) && /\d/.test(val), {
        message: 'Password must include at least one letter and one number.',
      }),
  })
  .refine((data) => Boolean(data.display_name || data.name), {
    message: 'Display name is required (2 to 120 characters).',
  });

const LoginSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address.').max(320),
  password: z.string().min(1, 'Password is required.').max(128),
});

const passthrough: RequestHandler = (_req, _res, next) => next();

export interface AuthRouterDeps {
  authRepo: AuthRepository;
  requireAuth: RequestHandler;
  sessionTtlHours: number;
  authRateLimiter?: RequestHandler;
  nowFn?: () => number;
}

function isUniqueEmailViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const pgErr = err as { code?: string };
  return pgErr.code === '23505';
}

export function createAuthRouter(deps: AuthRouterDeps): Router {
  const router = Router();
  const rateLimit = deps.authRateLimiter ?? passthrough;
  const nowFn = deps.nowFn ?? Date.now;
  const sessionTtlMs = Math.max(1, deps.sessionTtlHours) * 60 * 60 * 1000;

  router.post('/register', rateLimit, async (req, res, next) => {
    try {
      const parsed = RegisterSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-VALIDATION',
          message: parsed.error.issues[0]?.message ?? 'Invalid registration input.',
        });
        return;
      }

      const displayName = (parsed.data.display_name ?? parsed.data.name)!.trim();
      const email = normalizeEmail(parsed.data.email);

      const existing = await deps.authRepo.findUserByEmail(email);
      if (existing) {
        res.status(409).json({
          error_id: 'ERR-AUTH-EMAIL-EXISTS',
          message: 'An account with this email already exists.',
        });
        return;
      }

      const passwordHash = await hashPassword(parsed.data.password);
      let user;
      try {
        user = await deps.authRepo.createUser({
          displayName,
          email,
          passwordHash,
        });
      } catch (err) {
        if (isUniqueEmailViolation(err)) {
          res.status(409).json({
            error_id: 'ERR-AUTH-EMAIL-EXISTS',
            message: 'An account with this email already exists.',
          });
          return;
        }
        throw err;
      }

      const rawToken = generateSessionToken();
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(nowFn() + sessionTtlMs);
      await deps.authRepo.createSession({
        userId: user.user_id,
        tokenHash,
        expiresAt,
      });

      res.status(201).json({
        user,
        session: {
          token: rawToken,
          expires_at: expiresAt.toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', rateLimit, async (req, res, next) => {
    try {
      const parsed = LoginSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-VALIDATION',
          message: parsed.error.issues[0]?.message ?? 'Invalid login input.',
        });
        return;
      }

      const email = normalizeEmail(parsed.data.email);
      const userRow = await deps.authRepo.findUserByEmail(email);

      if (!userRow || userRow.status !== 'ACTIVE') {
        await verifyDummyPassword(parsed.data.password);
        res.status(401).json({
          error_id: 'ERR-AUTH-INVALID',
          message: 'Invalid email or password.',
        });
        return;
      }

      const valid = await verifyPassword(parsed.data.password, userRow.password_hash);
      if (!valid) {
        res.status(401).json({
          error_id: 'ERR-AUTH-INVALID',
          message: 'Invalid email or password.',
        });
        return;
      }

      const rawToken = generateSessionToken();
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(nowFn() + sessionTtlMs);
      await deps.authRepo.createSession({
        userId: userRow.user_id,
        tokenHash,
        expiresAt,
      });

      res.status(200).json({
        user: {
          user_id: userRow.user_id,
          display_name: userRow.display_name,
          email: userRow.email,
          status: userRow.status,
          created_at: userRow.created_at,
          updated_at: userRow.updated_at,
        },
        session: {
          token: rawToken,
          expires_at: expiresAt.toISOString(),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/logout', deps.requireAuth, async (req: AuthenticatedRequest, res, next) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      if (token) {
        await deps.authRepo.revokeSessionByTokenHash(hashSessionToken(token));
      }
      res.status(200).json({ logged_out: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', deps.requireAuth, (req: AuthenticatedRequest, res) => {
    res.status(200).json({ user: req.authUser });
  });

  return router;
}
