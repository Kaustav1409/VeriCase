import type { Pool, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import {
  hashPassword,
  hashSessionToken,
  SCRYPT_N,
  SCRYPT_P,
  SCRYPT_R,
  verifyPassword,
} from '../src/auth/index.js';
import { loadConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';

interface StoredUser {
  user_id: string;
  display_name: string;
  email: string;
  password_hash: string;
  status: string;
  created_at: string;
  updated_at: string;
}

interface StoredSession {
  session_id: string;
  user_id: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}

function createAuthInMemoryPool() {
  const users = new Map<string, StoredUser>();
  const usersByEmail = new Map<string, StoredUser>();
  const sessions = new Map<string, StoredSession>();
  const sessionsByHash = new Map<string, StoredSession>();

  async function execute<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'SELECT 1') {
      return { rows: [{ '?column?': 1 } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }

    if (sql.startsWith('INSERT INTO users')) {
      const email = String(params[2]);
      if (usersByEmail.has(email)) {
        const err = Object.assign(new Error('duplicate key value violates unique constraint'), {
          code: '23505',
        });
        throw err;
      }
      const now = new Date().toISOString();
      const row: StoredUser = {
        user_id: String(params[0]),
        display_name: String(params[1]),
        email,
        password_hash: String(params[3]),
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      };
      users.set(row.user_id, row);
      usersByEmail.set(row.email, row);
      return {
        rows: [
          {
            user_id: row.user_id,
            display_name: row.display_name,
            email: row.email,
            status: row.status,
            created_at: row.created_at,
            updated_at: row.updated_at,
          } as unknown as T,
        ],
        rowCount: 1,
      } as QueryResult<T>;
    }

    if (sql.startsWith('SELECT user_id, display_name, email, password_hash, status, created_at, updated_at FROM users WHERE email = $1')) {
      const u = usersByEmail.get(String(params[0]));
      return { rows: (u ? [u] : []) as unknown as T[], rowCount: u ? 1 : 0 } as QueryResult<T>;
    }

    if (sql.startsWith('INSERT INTO sessions')) {
      const now = new Date().toISOString();
      const row: StoredSession = {
        session_id: String(params[0]),
        user_id: String(params[1]),
        token_hash: String(params[2]),
        created_at: now,
        expires_at: String(params[3]),
        revoked_at: null,
        last_used_at: null,
      };
      sessions.set(row.session_id, row);
      sessionsByHash.set(row.token_hash, row);
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
    }

    if (sql.startsWith('SELECT s.session_id, u.user_id')) {
      const tokenHash = String(params[0]);
      const nowIso = String(params[1]);
      const s = sessionsByHash.get(tokenHash);
      if (!s || s.revoked_at !== null || s.expires_at <= nowIso) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      const u = users.get(s.user_id);
      if (!u || u.status !== 'ACTIVE') {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      return {
        rows: [
          {
            session_id: s.session_id,
            user_id: u.user_id,
            display_name: u.display_name,
            email: u.email,
            status: u.status,
            created_at: u.created_at,
            updated_at: u.updated_at,
          } as unknown as T,
        ],
        rowCount: 1,
      } as QueryResult<T>;
    }

    if (sql.startsWith('UPDATE sessions SET last_used_at = NOW()')) {
      const s = sessions.get(String(params[0]));
      if (s) s.last_used_at = new Date().toISOString();
      return { rows: [], rowCount: s ? 1 : 0 } as QueryResult<T>;
    }

    if (sql.startsWith('UPDATE sessions SET revoked_at = NOW() WHERE token_hash = $1')) {
      const s = sessionsByHash.get(String(params[0]));
      if (!s || s.revoked_at !== null) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      s.revoked_at = new Date().toISOString();
      return { rows: [], rowCount: 1 } as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in upgrade3-auth-core.test.ts: ${sql}`);
  }

  const pool = { query: execute, connect: vi.fn() } as unknown as Pool;
  return { pool, users, usersByEmail, sessions, sessionsByHash };
}

describe('Upgrade 3 Phase 3D-2 — Authentication Core & Ownership Schema Foundation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hashes passwords with unique scrypt salts, verifies in constant time, and rejects malformed hashes', async () => {
    const h1 = await hashPassword('ForensicPass2026');
    const h2 = await hashPassword('ForensicPass2026');

    expect(h1).not.toBe(h2);
    expect(h1).not.toContain('ForensicPass2026');
    expect(h1.startsWith(`scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$`)).toBe(true);

    expect(await verifyPassword('ForensicPass2026', h1)).toBe(true);
    expect(await verifyPassword('WrongPassword2026', h1)).toBe(false);
    expect(await verifyPassword('ForensicPass2026', 'sha256$invalid')).toBe(false);
    expect(await verifyPassword('ForensicPass2026', 'scrypt$16384$8$1$short$deadbeef')).toBe(false);
  });

  it('handles registration validation, normalized email uniqueness, scrypt storage, and safe response shaping', async () => {
    const db = createAuthInMemoryPool();
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64' });
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
    });

    // Weak / invalid / malformed inputs rejected
    expect(
      (await request(app).post('/auth/register').send({ display_name: 'Al', email: 'not-an-email', password: 'StrongPassword1' })).status,
    ).toBe(400);
    expect(
      (await request(app).post('/auth/register').send({ display_name: 'Alice', email: 'a@example.com', password: 'short1' })).status,
    ).toBe(400);
    expect(
      (await request(app).post('/auth/register').send({ display_name: 'Alice', email: 'a@example.com', password: 'alllettersonly' })).status,
    ).toBe(400);
    expect((await request(app).post('/auth/register').send({})).status).toBe(400);

    // Valid registration
    const reg = await request(app).post('/auth/register').send({
      display_name: 'Detective Elena Vance',
      email: '  Elena.Vance@Meridian.Lab  ',
      password: 'Case042Password!',
    });

    expect(reg.status).toBe(201);
    expect(reg.body.user.user_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(reg.body.user.email).toBe('elena.vance@meridian.lab');
    expect(reg.body.user.password_hash).toBeUndefined();
    expect(reg.body.session.token).toMatch(/^[A-Za-z0-9\-_]{32,}$/);

    // Stored DB row has scrypt hash, never plaintext password; session stores ONLY token hash
    const storedUser = db.users.get(reg.body.user.user_id)!;
    expect(storedUser.password_hash).not.toContain('Case042Password!');
    expect(storedUser.password_hash.startsWith('scrypt$')).toBe(true);

    const expectedTokenHash = hashSessionToken(reg.body.session.token);
    expect(db.sessionsByHash.has(expectedTokenHash)).toBe(true);
    expect(db.sessionsByHash.has(reg.body.session.token)).toBe(false);

    // Duplicate normalized email rejected with 409
    const dup = await request(app).post('/auth/register').send({
      display_name: 'Duplicate User',
      email: 'ELENA.VANCE@meridian.lab',
      password: 'AnotherPassword99',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error_id).toBe('ERR-AUTH-EMAIL-EXISTS');
  });

  it('enforces generic login errors, never logs passwords or tokens, and isolates user sessions through expiry and logout', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let nowMs = Date.parse('2026-12-23T12:00:00.000Z');
    const db = createAuthInMemoryPool();
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', SESSION_TTL_HOURS: '2' });
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      authNowFn: () => nowMs,
    });

    const regA = await request(app).post('/auth/register').send({
      display_name: 'Investigator A',
      email: 'usera@vericase.test',
      password: 'SecretPasswordA1',
    });
    const regB = await request(app).post('/auth/register').send({
      display_name: 'Investigator B',
      email: 'userb@vericase.test',
      password: 'SecretPasswordB2',
    });
    expect(regA.status).toBe(201);
    expect(regB.status).toBe(201);

    // Unknown email and wrong password return identical generic 401
    const unknownRes = await request(app)
      .post('/auth/login')
      .send({ email: 'nobody@vericase.test', password: 'SomePassword123' });
    const wrongPassRes = await request(app)
      .post('/auth/login')
      .send({ email: 'usera@vericase.test', password: 'WrongPassword123' });

    expect(unknownRes.status).toBe(401);
    expect(wrongPassRes.status).toBe(401);
    expect(unknownRes.body).toEqual(wrongPassRes.body);
    expect(unknownRes.body).toEqual({
      error_id: 'ERR-AUTH-INVALID',
      message: 'Invalid email or password.',
    });

    // Valid login succeeds
    const loginA = await request(app)
      .post('/auth/login')
      .send({ email: 'USERA@vericase.test', password: 'SecretPasswordA1' });
    expect(loginA.status).toBe(200);
    const tokenA = loginA.body.session.token as string;
    const tokenB = regB.body.session.token as string;

    // GET /auth/me resolves User A even if caller tries to spoof user_id in query/body
    const meA = await request(app)
      .get(`/auth/me?user_id=${regB.body.user.user_id}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(meA.status).toBe(200);
    expect(meA.body.user.user_id).toBe(regA.body.user.user_id);
    expect(meA.body.user.email).toBe('usera@vericase.test');

    // User B token resolves strictly to User B
    const meB = await request(app)
      .get('/auth/me')
      .set('Authorization', `Bearer ${tokenB}`);
    expect(meB.status).toBe(200);
    expect(meB.body.user.user_id).toBe(regB.body.user.user_id);

    // Missing or invalid token rejected
    expect((await request(app).get('/auth/me')).status).toBe(401);
    expect(
      (await request(app).get('/auth/me').set('Authorization', 'Bearer invalid-token-value-123456')).status,
    ).toBe(401);

    // Logout revokes session A; subsequent /auth/me fails while session B stays active
    const logoutA = await request(app)
      .post('/auth/logout')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(logoutA.status).toBe(200);
    expect(logoutA.body).toEqual({ logged_out: true });

    expect(
      (await request(app).get('/auth/me').set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(401);
    expect(
      (await request(app).get('/auth/me').set('Authorization', `Bearer ${tokenB}`)).status,
    ).toBe(200);

    // Advance clock past 2-hour TTL -> session B expires cleanly
    nowMs += 2 * 60 * 60 * 1000 + 1000;
    expect(
      (await request(app).get('/auth/me').set('Authorization', `Bearer ${tokenB}`)).status,
    ).toBe(401);

    // Verify no plaintext passwords or tokens appeared in any console log
    const allLogs = [
      ...logSpy.mock.calls.flat(),
      ...warnSpy.mock.calls.flat(),
      ...errSpy.mock.calls.flat(),
    ].join(' ');
    expect(allLogs).not.toContain('SecretPasswordA1');
    expect(allLogs).not.toContain('SecretPasswordB2');
    expect(allLogs).not.toContain(tokenA);
    expect(allLogs).not.toContain(tokenB);
  });

  it('rate-limits brute-force auth attempts independently without blocking /health', async () => {
    const db = createAuthInMemoryPool();
    const cfg = loadConfig({
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      AUTH_RATE_LIMIT_MAX: '2',
      AUTH_RATE_LIMIT_WINDOW_MS: '60000',
    });
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      rateLimit: { enabled: true, nowFn: () => 5_000_000 },
    });

    const r1 = await request(app)
      .post('/auth/login')
      .send({ email: 'x@example.com', password: 'WrongPassword1' });
    const r2 = await request(app)
      .post('/auth/login')
      .send({ email: 'x@example.com', password: 'WrongPassword1' });
    const r3 = await request(app)
      .post('/auth/login')
      .send({ email: 'x@example.com', password: 'WrongPassword1' });

    expect(r1.status).toBe(401);
    expect(r2.status).toBe(401);
    expect(r3.status).toBe(429);
    expect(r3.body.error_id).toBe('ERR-RATE-LIMIT');
    expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // /health remains completely unthrottled
    expect((await request(app).get('/health')).status).toBe(200);
  });

  it('migration 002 adds users, sessions, and nullable ownership columns safely without destructive statements', async () => {
    const executed: string[] = [];
    await runMigrations('postgres://unused', 768, {
      pool: {
        query: vi.fn(async (sql: string) => {
          executed.push(sql);
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }),
      },
    });

    // schema.sql + 001 + 002
    expect(executed).toHaveLength(3);
    const mig002 = executed[2];
    expect(mig002).toContain('CREATE TABLE IF NOT EXISTS users');
    expect(mig002).toContain('CREATE TABLE IF NOT EXISTS sessions');
    expect(mig002).toContain('ADD COLUMN IF NOT EXISTS owner_user_id UUID REFERENCES users(user_id)');
    expect(mig002).toContain('idx_cases_owner_user_id');
    expect(mig002).toContain('idx_eval_runs_owner_user_id');

    // Strip SQL comments and verify zero destructive statements exist in migration 002
    const executableSql = mig002
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .toUpperCase();
    expect(executableSql).not.toContain('DROP TABLE');
    expect(executableSql).not.toContain('DROP COLUMN');
    expect(executableSql).not.toContain('TRUNCATE');
    expect(executableSql).not.toContain('DELETE FROM');
    expect(executableSql).not.toContain('UPDATE CASES');
  });
});
