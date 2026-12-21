import type { Pool } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';

function makeApp(pool: Pool, healthDbTimeoutMs = 5000) {
  const cfg = loadConfig({
    NODE_ENV: 'test',
    CORS_ORIGIN: 'https://veri-case.vercel.app',
  });
  return createApp({
    pool,
    cfg,
    embedder: new MockEmbeddingProvider(cfg.embeddingDim),
    llm: new MockLlmProvider(),
    healthDbTimeoutMs,
  });
}

describe('Upgrade 2 Phase 2 — Real PostgreSQL Health Probe (GET /health)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns HTTP 200 with database: "connected" and preserves all existing fields when SELECT 1 succeeds', async () => {
    const querySpy = vi.fn(async (sql: string) => {
      expect(sql).toBe('SELECT 1');
      return { rows: [{ '?column?': 1 }] };
    });
    const fakePool = { query: querySpy, connect: vi.fn() } as unknown as Pool;
    const app = makeApp(fakePool);

    const res = await request(app)
      .get('/health')
      .set('Origin', 'https://veri-case.vercel.app');

    expect(res.status).toBe(200);
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(res.body).toMatchObject({
      status: 'ok',
      database: 'connected',
      embedding_model: expect.any(String),
      llm_model: expect.any(String),
      queue: { pending: 0, inFlight: 0 },
    });
    expect(typeof res.body.db_latency_ms).toBe('number');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['access-control-allow-origin']).toBe('https://veri-case.vercel.app');
  });

  it('returns HTTP 503 with database: "disconnected" on query error without exposing raw DB details', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fakePool = {
      query: vi.fn(async () => {
        throw new Error('FATAL: password authentication failed for user "secret_admin" at ep-hidden.neon.tech');
      }),
      connect: vi.fn(),
    } as unknown as Pool;
    const app = makeApp(fakePool);

    const res = await request(app).get('/health');

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      status: 'degraded',
      database: 'disconnected',
      db_latency_ms: null,
      embedding_model: expect.any(String),
      llm_model: expect.any(String),
      queue: { pending: 0, inFlight: 0 },
    });

    const bodyStr = JSON.stringify(res.body);
    expect(bodyStr).not.toContain('secret_admin');
    expect(bodyStr).not.toContain('ep-hidden.neon.tech');
    expect(bodyStr).not.toContain('password');

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logged = String(warnSpy.mock.calls[0]?.[0] ?? '');
    expect(JSON.parse(logged)).toEqual({
      level: 'warn',
      event: 'health_db_probe_failed',
      reason: 'query_error',
    });
  });

  it('bounds hung DB queries with timeout, returns HTTP 503 promptly, and absorbs late rejections safely', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let rejectLate!: (err: Error) => void;
    const fakePool = {
      query: vi.fn(
        () =>
          new Promise((_resolve, reject) => {
            rejectLate = reject;
          }),
      ),
      connect: vi.fn(),
    } as unknown as Pool;

    const app = makeApp(fakePool, 40);

    const started = Date.now();
    const res = await request(app).get('/health');
    const elapsed = Date.now() - started;

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.database).toBe('disconnected');
    expect(res.body.db_latency_ms).toBeNull();
    expect(elapsed).toBeLessThan(1500);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warnSpy.mock.calls[0]?.[0] ?? ''))).toEqual({
      level: 'warn',
      event: 'health_db_probe_failed',
      reason: 'timeout',
    });

    // Trigger late rejection after timeout won -> must not cause UnhandledPromiseRejection
    rejectLate(new Error('late socket close'));
    await new Promise((r) => setTimeout(r, 10));
  });
});
