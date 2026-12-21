import type { NextFunction, Request, RequestHandler, Response } from 'express';

export interface FixedWindowRateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  maxEntries?: number;
  enabled?: boolean;
  nowFn?: () => number;
  keyGenerator?: (req: Request) => string;
}

interface WindowEntry {
  count: number;
  resetAt: number;
}

export interface RateLimiterMiddleware extends RequestHandler {
  getEntryCount(): number;
}

const DEFAULT_MAX_ENTRIES = 5000;

/**
 * Dependency-free, bounded-memory fixed-window rate limiter.
 * Uses an in-memory Map with lazy stale-entry pruning and oldest-key eviction
 * (no background setInterval timers).
 */
export function createFixedWindowRateLimiter(
  options: FixedWindowRateLimiterOptions,
): RateLimiterMiddleware {
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const windowMs = Math.max(1000, Math.floor(options.windowMs));
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_MAX_ENTRIES));
  const enabled = options.enabled ?? true;
  const nowFn = options.nowFn ?? Date.now;
  const keyGenerator =
    options.keyGenerator ?? ((req: Request) => req.ip || req.socket?.remoteAddress || 'unknown');

  const buckets = new Map<string, WindowEntry>();

  function pruneIfNeeded(now: number): void {
    if (buckets.size < maxEntries) return;

    // Pass 1: remove expired entries
    for (const [k, entry] of buckets) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }

    // Pass 2: if still at capacity, evict oldest inserted keys
    while (buckets.size >= maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) break;
      buckets.delete(oldestKey);
    }
  }

  const middleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    if (!enabled) {
      next();
      return;
    }

    const now = nowFn();
    const key = keyGenerator(req) || 'unknown';
    const existing = buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      if (!existing) {
        pruneIfNeeded(now);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error_id: 'ERR-RATE-LIMIT',
        message: 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }

    existing.count += 1;
    next();
  };

  return Object.assign(middleware, {
    getEntryCount: () => buckets.size,
  });
}
