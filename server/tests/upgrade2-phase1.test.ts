import type { Pool, PoolClient } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, withTransaction } from '../src/db/pool.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { TEST_AUTH_USER } from './test-auth.js';

describe('Upgrade 2 Phase 1 — Security Headers & Pool Error Handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('disables X-Powered-By, applies required security headers, and preserves CORS behavior', async () => {
    const cfg = loadConfig({
      NODE_ENV: 'test',
      CORS_ORIGIN: 'https://veri-case.vercel.app',
    });
    const fakePool = {
      query: vi.fn(),
      connect: vi.fn(),
    } as unknown as Pool;

    const app = createApp({
      pool: fakePool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    // Allowed origin on /health
    const okRes = await request(app)
      .get('/health')
      .set('Origin', 'https://veri-case.vercel.app');

    expect(okRes.status).toBe(200);
    expect(okRes.headers['x-powered-by']).toBeUndefined();
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect(okRes.headers['x-frame-options']).toBe('DENY');
    expect(okRes.headers['referrer-policy']).toBe('no-referrer');
    expect(okRes.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(okRes.headers['content-security-policy']).toBeUndefined();
    expect(okRes.headers['access-control-allow-origin']).toBe('https://veri-case.vercel.app');

    // Untrusted origin on 404 still receives security headers and blocks CORS
    const blockedRes = await request(app)
      .get('/cases/not-a-uuid')
      .set('Origin', 'https://evil.example.com');

    expect(blockedRes.status).toBe(404);
    expect(blockedRes.headers['x-powered-by']).toBeUndefined();
    expect(blockedRes.headers['x-content-type-options']).toBe('nosniff');
    expect(blockedRes.headers['x-frame-options']).toBe('DENY');
    expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('catches idle-client pool errors without crashing and logs only sanitized structured fields', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pool = createPool('postgres://secret_user:secret_pass@db.example.com:5432/vericase');

    try {
      const fakeErr = Object.assign(
        new Error('Connection terminated unexpectedly for postgres://secret_user:secret_pass@db.example.com'),
        { code: '57P01' },
      );

      // Emitting an error event on the pool must not throw an uncaught exception
      expect(() => {
        pool.emit('error', fakeErr, {} as PoolClient);
      }).not.toThrow();

      expect(errSpy).toHaveBeenCalledTimes(1);
      const logged = String(errSpy.mock.calls[0]?.[0] ?? '');
      const parsed = JSON.parse(logged) as Record<string, unknown>;
      expect(parsed).toEqual({
        level: 'error',
        event: 'pg_pool_idle_client_error',
        code: '57P01',
      });
      expect(logged).not.toContain('secret_user');
      expect(logged).not.toContain('secret_pass');
      expect(logged).not.toContain('db.example.com');
      expect(logged).not.toContain('Connection terminated');
    } finally {
      await pool.end();
    }
  });

  it('preserves withTransaction rollback and error propagation on query failure', async () => {
    const queries: string[] = [];
    const release = vi.fn();
    const fakeClient = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [] };
      }),
      release,
    } as unknown as PoolClient;

    const fakePool = {
      connect: vi.fn(async () => fakeClient),
    } as unknown as Pool;

    await expect(
      withTransaction(fakePool, async () => {
        throw new Error('simulated_tx_failure');
      }),
    ).rejects.toThrow('simulated_tx_failure');

    expect(queries).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('configures an explicit 10,000 ms connectionTimeoutMillis on the PostgreSQL pool', async () => {
    const pool = createPool('postgres://user:pass@localhost:5432/vericase');
    try {
      expect(pool.options.connectionTimeoutMillis).toBe(10_000);
      expect(pool.options.connectionString).toBe('postgres://user:pass@localhost:5432/vericase');
    } finally {
      await pool.end();
    }
  });
});
