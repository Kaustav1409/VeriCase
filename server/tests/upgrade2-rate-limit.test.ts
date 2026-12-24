import type { Request } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { createFixedWindowRateLimiter } from '../src/middleware/rate-limit.js';
import { TEST_AUTH_USER } from './test-auth.js';

function makeRateLimitedApp(opts: {
  askMax?: number;
  askWindowMs?: number;
  evalMax?: number;
  evalWindowMs?: number;
  maxEntries?: number;
  nowFn?: () => number;
  keyGenerator?: (req: Request) => string;
  pool?: Pool;
  nodeEnv?: 'development' | 'test' | 'production';
  trustProxyHops?: string;
} = {}) {
  const cfg = loadConfig({
    NODE_ENV: opts.nodeEnv ?? 'test',
    ASK_RATE_LIMIT_MAX: String(opts.askMax ?? 2),
    ASK_RATE_LIMIT_WINDOW_MS: String(opts.askWindowMs ?? 60000),
    EVAL_RATE_LIMIT_MAX: String(opts.evalMax ?? 2),
    EVAL_RATE_LIMIT_WINDOW_MS: String(opts.evalWindowMs ?? 300000),
    TRUST_PROXY_HOPS: opts.trustProxyHops,
  });

  const fakePool =
    opts.pool ??
    ({
      query: vi.fn(async (sql: string) => {
        if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
        return { rows: [] };
      }),
      connect: vi.fn(),
    } as unknown as Pool);

  const app = createApp({
    pool: fakePool,
    cfg,
    embedder: new MockEmbeddingProvider(cfg.embeddingDim),
    llm: new MockLlmProvider(),
    testAuthUser: cfg.nodeEnv === 'test' ? TEST_AUTH_USER : undefined,
    rateLimit: {
      enabled: true,
      nowFn: opts.nowFn,
      maxEntries: opts.maxEntries,
      keyGenerator: opts.keyGenerator,
    },
  });

  return { app, cfg };
}

describe('Upgrade 2 Phase 3 — Dependency-Free Fixed-Window Rate Limiting', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows requests within limit, rejects excess with 429 + Retry-After + ERR-RATE-LIMIT, and resets after window expiration', async () => {
    let now = 1_000_000;
    const { app } = makeRateLimitedApp({
      askMax: 2,
      askWindowMs: 60_000,
      nowFn: () => now,
    });

    // Requests 1 & 2 pass through limiter (hit route validation -> 404 ERR-13 for non-UUID)
    const r1 = await request(app).post('/cases/not-a-uuid/ask').send({ question: 'test question' });
    const r2 = await request(app).post('/cases/not-a-uuid/ask').send({ question: 'test question' });
    expect(r1.status).toBe(404);
    expect(r1.body.error_id).toBe('ERR-13');
    expect(r2.status).toBe(404);

    // Request 3 within same window -> 429 ERR-RATE-LIMIT
    now += 10_000; // 50s remaining
    const r3 = await request(app).post('/cases/not-a-uuid/ask').send({ question: 'test question' });
    expect(r3.status).toBe(429);
    expect(Number(r3.headers['retry-after'])).toBe(50);
    expect(r3.body).toEqual({
      error_id: 'ERR-RATE-LIMIT',
      message: 'Too many requests. Please wait a moment and try again.',
    });

    // Advance clock past window -> counter resets and request passes again
    now += 50_000;
    const r4 = await request(app).post('/cases/not-a-uuid/ask').send({ question: 'test question' });
    expect(r4.status).toBe(404);
    expect(r4.body.error_id).toBe('ERR-13');
  });

  it('maintains independent buckets for /ask and /eval/run, while leaving GET /eval/runs and GET /health unthrottled', async () => {
    const now = 2_000_000;
    const { app } = makeRateLimitedApp({
      askMax: 1,
      evalMax: 1,
      nowFn: () => now,
    });

    // Exhaust /ask bucket
    await request(app).post('/cases/not-a-uuid/ask').send({ question: 'hello' });
    const askBlocked = await request(app).post('/cases/not-a-uuid/ask').send({ question: 'hello' });
    expect(askBlocked.status).toBe(429);

    // /eval/run bucket is still open for 1 request (returns 404 ERR-13 since no sample case in fakePool)
    const eval1 = await request(app).post('/eval/run').send({});
    expect(eval1.status).toBe(404);
    expect(eval1.body.error_id).toBe('ERR-13');

    // Second /eval/run is rate-limited
    const eval2 = await request(app).post('/eval/run').send({});
    expect(eval2.status).toBe(429);
    expect(Number(eval2.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(eval2.body.error_id).toBe('ERR-RATE-LIMIT');

    // Read-only GET /eval/runs and GET /health remain completely unthrottled
    for (let i = 0; i < 4; i += 1) {
      const runsRes = await request(app).get('/eval/runs');
      expect(runsRes.status).toBe(200);
      const healthRes = await request(app).get('/health');
      expect(healthRes.status).toBe(200);
    }
  });

  it('tracks distinct client identities separately and enforces bounded map pruning', async () => {
    let now = 3_000_000;
    const limiter = createFixedWindowRateLimiter({
      maxRequests: 1,
      windowMs: 10_000,
      maxEntries: 3,
      nowFn: () => now,
      keyGenerator: (req) => String(req.headers['x-test-client'] ?? 'anon'),
    });

    const invoke = (clientId: string) => {
      let statusCode = 200;
      let nextCalled = false;
      const req = { headers: { 'x-test-client': clientId } } as unknown as Request;
      const res = {
        setHeader: vi.fn(),
        status(code: number) {
          statusCode = code;
          return this;
        },
        json: vi.fn(),
      } as unknown as Parameters<typeof limiter>[1];
      limiter(req, res, () => {
        nextCalled = true;
      });
      return { statusCode, nextCalled };
    };

    expect(invoke('client-a').nextCalled).toBe(true);
    expect(invoke('client-a').statusCode).toBe(429);
    expect(invoke('client-b').nextCalled).toBe(true);
    expect(invoke('client-c').nextCalled).toBe(true);
    expect(limiter.getEntryCount()).toBe(3);

    // Adding client-d when full evicts oldest entry so size never exceeds maxEntries (3)
    expect(invoke('client-d').nextCalled).toBe(true);
    expect(limiter.getEntryCount()).toBeLessThanOrEqual(3);

    // Expired entries are pruned cleanly on next insertion
    now += 15_000;
    expect(invoke('client-e').nextCalled).toBe(true);
    expect(limiter.getEntryCount()).toBe(1);
  });

  it('sets trust proxy to 1 in production and 0 in development/test by default, and rejects invalid config values', () => {
    const prod = makeRateLimitedApp({ nodeEnv: 'production' });
    const dev = makeRateLimitedApp({ nodeEnv: 'development' });
    const testApp = makeRateLimitedApp({ nodeEnv: 'test' });

    expect(prod.app.get('trust proxy')).toBe(1);
    expect(dev.app.get('trust proxy')).toBe(0);
    expect(testApp.app.get('trust proxy')).toBe(0);

    // Invalid rate limit values must fail Zod config validation cleanly
    expect(() => loadConfig({ ASK_RATE_LIMIT_MAX: '0' })).toThrow();
    expect(() => loadConfig({ EVAL_RATE_LIMIT_WINDOW_MS: '100' })).toThrow();
  });
});
