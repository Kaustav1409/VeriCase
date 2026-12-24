import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { AnsweringService } from '../src/answering/service.js';
import { CaseRepository } from '../src/cases/repository.js';
import { SAMPLE_CASE_TITLE, SampleCaseLoader } from '../src/cases/sample-loader.js';
import { loadConfig } from '../src/config.js';
import { DocumentRepository } from '../src/documents/repository.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { EvalRepository } from '../src/eval/repository.js';
import { EvalService } from '../src/eval/service.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { RetrievalRepository } from '../src/retrieval/repository.js';
import { HybridRetrievalService } from '../src/retrieval/service.js';
import { LocalEvidenceStorage } from '../src/storage/index.js';
import { TEST_AUTH_USER } from './test-auth.js';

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

interface StoredCase {
  case_id: string;
  owner_user_id: string | null;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
}

interface StoredDoc {
  document_id: string;
  case_id: string;
  filename: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  content_sha256: string | null;
  storage_provider: string;
  status: string;
  error_message: string | null;
  page_count: number | null;
  segment_count: number;
  uploaded_at: string;
  indexed_at: string | null;
}

interface StoredSeg {
  segment_id: string;
  case_id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  page_number: number | null;
  line_start: number | null;
  line_end: number | null;
  char_start: number;
  char_end: number;
  embedding: number[];
}

interface StoredEvalRun {
  run_id: string;
  owner_user_id: string | null;
  created_at: string;
  summary_json: string;
  results: Array<{ eval_id: string; expected_status: string; actual_status: string; passed: boolean; details_json: string }>;
}

function cosineSim(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

function parseVector(raw: string): number[] {
  return raw
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((v) => Number(v.trim()));
}

/**
 * Full multi-user in-memory PostgreSQL mock enforcing real SQL ownership predicates
 * (`owner_user_id = $...`, `INNER JOIN cases c ON c.case_id = s.case_id AND c.owner_user_id = $4`,
 * `sessions` expiry/revocation, and `eval_runs.owner_user_id`).
 */
function createMultiUserInMemoryPool() {
  const users = new Map<string, StoredUser>();
  const usersByEmail = new Map<string, StoredUser>();
  const sessions = new Map<string, StoredSession>();
  const sessionsByHash = new Map<string, StoredSession>();
  const cases = new Map<string, StoredCase>();
  const docs = new Map<string, StoredDoc>();
  const segs = new Map<string, StoredSeg>();
  const evalRuns = new Map<string, StoredEvalRun>();

  async function execute<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'SELECT 1') {
      return { rows: [{ '?column?': 1 } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SELECT pg_advisory_xact_lock')) {
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT pg_try_advisory_lock')) {
      return { rows: [{ acquired: true } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT pg_advisory_unlock')) {
      return { rows: [{ pg_advisory_unlock: true } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }

    // Users & Sessions
    if (sql.startsWith('INSERT INTO users')) {
      const email = String(params[2]);
      if (usersByEmail.has(email)) {
        throw Object.assign(new Error('duplicate email'), { code: '23505' });
      }
      const now = new Date().toISOString();
      const u: StoredUser = {
        user_id: String(params[0]),
        display_name: String(params[1]),
        email,
        password_hash: String(params[3]),
        status: 'ACTIVE',
        created_at: now,
        updated_at: now,
      };
      users.set(u.user_id, u);
      usersByEmail.set(u.email, u);
      return {
        rows: [
          {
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
    if (sql.startsWith('SELECT user_id, display_name, email, password_hash, status, created_at, updated_at FROM users WHERE email = $1')) {
      const u = usersByEmail.get(String(params[0]));
      return { rows: (u ? [u] : []) as unknown as T[], rowCount: u ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO sessions')) {
      const now = new Date().toISOString();
      const s: StoredSession = {
        session_id: String(params[0]),
        user_id: String(params[1]),
        token_hash: String(params[2]),
        created_at: now,
        expires_at: String(params[3]),
        revoked_at: null,
        last_used_at: null,
      };
      sessions.set(s.session_id, s);
      sessionsByHash.set(s.token_hash, s);
      return { rows: [s as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT s.session_id, u.user_id')) {
      const s = sessionsByHash.get(String(params[0]));
      const nowIso = String(params[1]);
      if (!s || s.revoked_at !== null || s.expires_at <= nowIso) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      const u = users.get(s.user_id);
      if (!u || u.status !== 'ACTIVE') return { rows: [], rowCount: 0 } as QueryResult<T>;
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
      if (!s || s.revoked_at !== null) return { rows: [], rowCount: 0 } as QueryResult<T>;
      s.revoked_at = new Date().toISOString();
      return { rows: [], rowCount: 1 } as QueryResult<T>;
    }

    // Cases (owner-scoped)
    if (sql.startsWith('INSERT INTO cases')) {
      const now = new Date().toISOString();
      const row: StoredCase = {
        case_id: String(params[0]),
        title: String(params[1]),
        description: String(params[2]),
        owner_user_id: params[3] ? String(params[3]) : null,
        created_at: now,
        updated_at: now,
      };
      cases.set(row.case_id, row);
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id, owner_user_id, title, description, created_at, updated_at FROM cases WHERE owner_user_id = $1 AND title = $2')) {
      const ownerId = String(params[0]);
      const title = String(params[1]);
      const matched = [...cases.values()].find((c) => c.owner_user_id === ownerId && c.title === title);
      return { rows: (matched ? [matched] : []) as unknown as T[], rowCount: matched ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id FROM cases WHERE case_id = $1 AND owner_user_id = $2')) {
      const c = cases.get(String(params[0]));
      const ok = c && c.owner_user_id === String(params[1]);
      return { rows: (ok ? [{ case_id: c.case_id }] : []) as unknown as T[], rowCount: ok ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.includes('FROM cases c') && sql.includes('WHERE c.case_id = $1 AND c.owner_user_id = $2')) {
      const c = cases.get(String(params[0]));
      if (!c || c.owner_user_id !== String(params[1])) return { rows: [], rowCount: 0 } as QueryResult<T>;
      const cd = [...docs.values()].filter((d) => d.case_id === c.case_id);
      return {
        rows: [{ ...c, document_count: cd.length, indexed_count: cd.filter((d) => d.status === 'INDEXED').length } as unknown as T],
        rowCount: 1,
      } as QueryResult<T>;
    }
    if (sql.includes('FROM cases c') && sql.includes('WHERE c.owner_user_id = $1')) {
      const ownerId = String(params[0]);
      const rows = [...cases.values()]
        .filter((c) => c.owner_user_id === ownerId)
        .map((c) => {
          const cd = [...docs.values()].filter((d) => d.case_id === c.case_id);
          return { ...c, document_count: cd.length, indexed_count: cd.filter((d) => d.status === 'INDEXED').length };
        });
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.includes('FROM cases c') && sql.includes('WHERE c.case_id = $1')) {
      const c = cases.get(String(params[0]));
      if (!c) return { rows: [], rowCount: 0 } as QueryResult<T>;
      const cd = [...docs.values()].filter((d) => d.case_id === c.case_id);
      return {
        rows: [{ ...c, document_count: cd.length, indexed_count: cd.filter((d) => d.status === 'INDEXED').length } as unknown as T],
        rowCount: 1,
      } as QueryResult<T>;
    }
    if (sql.startsWith('UPDATE cases SET') && sql.includes('WHERE case_id = $1 AND owner_user_id = $4')) {
      const c = cases.get(String(params[0]));
      if (!c || c.owner_user_id !== String(params[3])) return { rows: [], rowCount: 0 } as QueryResult<T>;
      if (params[1] !== null && params[1] !== undefined) c.title = String(params[1]);
      if (params[2] !== null && params[2] !== undefined) c.description = String(params[2]);
      c.updated_at = new Date().toISOString();
      return { rows: [c as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM cases WHERE case_id = $1 AND owner_user_id = $2')) {
      const c = cases.get(String(params[0]));
      if (!c || c.owner_user_id !== String(params[1])) return { rows: [], rowCount: 0 } as QueryResult<T>;
      cases.delete(c.case_id);
      for (const [id, d] of docs) if (d.case_id === c.case_id) docs.delete(id);
      for (const [id, s] of segs) if (s.case_id === c.case_id) segs.delete(id);
      return { rows: [], rowCount: 1 } as QueryResult<T>;
    }

    // Documents
    if (sql.startsWith('SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes')) {
      const total = [...docs.values()]
        .filter((d) => d.case_id === String(params[0]))
        .reduce((acc, d) => acc + d.size_bytes, 0);
      return { rows: [{ total_bytes: String(total) } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO documents')) {
      const row: StoredDoc = {
        document_id: String(params[0]),
        case_id: String(params[1]),
        filename: String(params[2]),
        stored_name: String(params[3]),
        mime_type: String(params[4]),
        size_bytes: Number(params[5]),
        content_sha256: params[6] ? String(params[6]) : null,
        storage_provider: params[7] ? String(params[7]) : 'local',
        status: 'QUEUED',
        error_message: null,
        page_count: null,
        segment_count: 0,
        uploaded_at: new Date().toISOString(),
        indexed_at: null,
      };
      docs.set(row.document_id, row);
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT stored_name FROM documents WHERE case_id = $1')) {
      const rows = [...docs.values()]
        .filter((d) => d.case_id === String(params[0]))
        .map((d) => ({ stored_name: d.stored_name }));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (
      sql.startsWith('SELECT d.* FROM documents d INNER JOIN cases c') &&
      sql.includes('d.document_id = $2 AND c.owner_user_id = $3')
    ) {
      const caseId = String(params[0]);
      const docId = String(params[1]);
      const ownerId = String(params[2]);
      const c = cases.get(caseId);
      const d = docs.get(docId);
      const rows = c && c.owner_user_id === ownerId && d && d.case_id === caseId ? [d] : [];
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (
      sql.startsWith('SELECT d.* FROM documents d INNER JOIN cases c') &&
      sql.includes('WHERE d.case_id = $1 AND c.owner_user_id = $2')
    ) {
      const caseId = String(params[0]);
      const ownerId = String(params[1]);
      const c = cases.get(caseId);
      if (!c || c.owner_user_id !== ownerId) {
        return { rows: [], rowCount: 0 } as QueryResult<T>;
      }
      const rows = [...docs.values()].filter((d) => d.case_id === caseId);
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT * FROM documents WHERE case_id = $1 AND document_id = $2')) {
      const d = docs.get(String(params[1]));
      const rows = d && d.case_id === String(params[0]) ? [d] : [];
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT * FROM documents WHERE case_id = $1')) {
      const rows = [...docs.values()].filter((d) => d.case_id === String(params[0]));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith("UPDATE documents SET status = 'QUEUED', error_message = NULL WHERE case_id = $1 AND document_id = $2 AND status = 'FAILED'")) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0]) || d.status !== 'FAILED') return { rows: [], rowCount: 0 } as QueryResult<T>;
      d.status = 'QUEUED';
      d.error_message = null;
      return { rows: [d as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith("UPDATE documents SET status = 'INDEXED'")) {
      const d = docs.get(String(params[1]));
      if (d && d.case_id === String(params[0])) {
        d.status = 'INDEXED';
        d.error_message = null;
        d.segment_count = Number(params[2]);
        d.page_count = params[3] === null || params[3] === undefined ? null : Number(params[3]);
        d.indexed_at = new Date().toISOString();
      }
      return { rows: [], rowCount: d ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('UPDATE documents SET status = $3')) {
      const d = docs.get(String(params[1]));
      if (d && d.case_id === String(params[0])) {
        d.status = String(params[2]);
        if (params[3] !== null && params[3] !== undefined) d.error_message = String(params[3]);
      }
      return { rows: [], rowCount: d ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM documents d USING cases c')) {
      const caseId = String(params[0]);
      const docId = String(params[1]);
      const ownerId = String(params[2]);
      const c = cases.get(caseId);
      const d = docs.get(docId);
      if (!c || c.owner_user_id !== ownerId || !d || d.case_id !== caseId) {
        return { rows: [], rowCount: 0 } as QueryResult<T>;
      }
      docs.delete(d.document_id);
      for (const [id, s] of segs) if (s.document_id === d.document_id) segs.delete(id);
      return { rows: [{ stored_name: d.stored_name } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2 RETURNING stored_name')) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) return { rows: [], rowCount: 0 } as QueryResult<T>;
      docs.delete(d.document_id);
      for (const [id, s] of segs) if (s.document_id === d.document_id) segs.delete(id);
      return { rows: [{ stored_name: d.stored_name } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }

    // Segments & Owner-Scoped Retrieval
    if (sql.startsWith('DELETE FROM segments WHERE case_id = $1 AND document_id = $2')) {
      for (const [id, s] of segs) {
        if (s.case_id === String(params[0]) && s.document_id === String(params[1])) segs.delete(id);
      }
      return { rows: [], rowCount: 0 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO segments')) {
      const s: StoredSeg = {
        segment_id: String(params[0]),
        case_id: String(params[1]),
        document_id: String(params[2]),
        chunk_index: Number(params[3]),
        content: String(params[4]),
        page_number: params[5] === null ? null : Number(params[5]),
        line_start: params[6] === null ? null : Number(params[6]),
        line_end: params[7] === null ? null : Number(params[7]),
        char_start: Number(params[8]),
        char_end: Number(params[9]),
        embedding: parseVector(String(params[10])),
      };
      segs.set(s.segment_id, s);
      return { rows: [], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.includes('FROM segments s') && sql.includes('AS similarity')) {
      const caseId = String(params[0]);
      const qVec = parseVector(String(params[1]));
      const limit = Number(params[2]);
      const ownerId = params[3] ? String(params[3]) : null;
      const c = cases.get(caseId);
      if (ownerId && (!c || c.owner_user_id !== ownerId)) {
        return { rows: [], rowCount: 0 } as QueryResult<T>;
      }
      const rows = [...segs.values()]
        .filter((s) => s.case_id === caseId && docs.get(s.document_id)?.status === 'INDEXED')
        .map((s) => ({
          ...s,
          filename: docs.get(s.document_id)!.filename,
          similarity: cosineSim(s.embedding, qVec),
        }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.includes('FROM segments s') && sql.includes('AS fts_rank')) {
      const caseId = String(params[0]);
      const term = String(params[1]).toLowerCase();
      const limit = Number(params[2]);
      const ownerId = params[3] ? String(params[3]) : null;
      const c = cases.get(caseId);
      if (ownerId && (!c || c.owner_user_id !== ownerId)) {
        return { rows: [], rowCount: 0 } as QueryResult<T>;
      }
      const words = term.split(/\s+/).filter((w) => w.length >= 3);
      const rows = [...segs.values()]
        .filter((s) => s.case_id === caseId && docs.get(s.document_id)?.status === 'INDEXED')
        .filter((s) => words.some((w) => s.content.toLowerCase().includes(w)))
        .map((s) => ({
          ...s,
          filename: docs.get(s.document_id)!.filename,
          fts_rank: 0.5,
        }))
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }

    // Eval runs & results
    if (sql.startsWith('INSERT INTO eval_runs')) {
      const now = new Date().toISOString();
      const run: StoredEvalRun = {
        run_id: String(params[0]),
        summary_json: String(params[1]),
        owner_user_id: params[2] ? String(params[2]) : null,
        created_at: now,
        results: [],
      };
      evalRuns.set(run.run_id, run);
      return { rows: [{ created_at: now } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO eval_results')) {
      const run = evalRuns.get(String(params[0]));
      run?.results.push({
        eval_id: String(params[1]),
        expected_status: String(params[2]),
        actual_status: String(params[3]),
        passed: Boolean(params[4]),
        details_json: String(params[5]),
      });
      return { rows: [], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT run_id, created_at, summary_json FROM eval_runs WHERE owner_user_id = $1')) {
      const ownerId = String(params[0]);
      const rows = [...evalRuns.values()]
        .filter((r) => r.owner_user_id === ownerId)
        .map((r) => ({ run_id: r.run_id, created_at: r.created_at, summary_json: r.summary_json }));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT run_id, created_at, summary_json FROM eval_runs WHERE run_id = $1 AND owner_user_id = $2')) {
      const r = evalRuns.get(String(params[0]));
      if (!r || r.owner_user_id !== String(params[1])) return { rows: [], rowCount: 0 } as QueryResult<T>;
      return { rows: [{ run_id: r.run_id, created_at: r.created_at, summary_json: r.summary_json } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT eval_id, expected_status, actual_status, passed, details_json FROM eval_results WHERE run_id = $1')) {
      const r = evalRuns.get(String(params[0]));
      return { rows: (r ? r.results : []) as unknown as T[], rowCount: r ? r.results.length : 0 } as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in ts14-user-isolation.test.ts: ${sql}`);
  }

  const client = { query: execute, release: () => undefined } as unknown as PoolClient;
  const pool = { query: execute, connect: async () => client } as unknown as Pool;
  return { pool, users, sessions, cases, docs, segs, evalRuns };
}

describe('TS-14 — Adversarial Multi-User Authentication & Ownership Isolation', () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    for (const d of tempDirs) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('blocks anonymous, invalid, expired, and revoked sessions across all operational routes while keeping /health public', async () => {
    let nowMs = Date.parse('2026-12-23T14:00:00.000Z');
    const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vericase-ts14-auth-'));
    tempDirs.push(uploadsDir);

    const db = createMultiUserInMemoryPool();
    const cfg = loadConfig({
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
      SESSION_TTL_HOURS: '1',
    });
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      authNowFn: () => nowMs,
    });

    // /health remains public
    expect((await request(app).get('/health')).status).toBe(200);

    // Anonymous requests rejected across every operational route
    const fakeId = crypto.randomUUID();
    expect((await request(app).get('/cases')).status).toBe(401);
    expect((await request(app).post('/cases').send({ title: 'Anon Case' })).status).toBe(401);
    expect((await request(app).post('/cases/load-sample')).status).toBe(401);
    expect((await request(app).get(`/cases/${fakeId}`)).status).toBe(401);
    expect((await request(app).patch(`/cases/${fakeId}`).send({ title: 'Hacked' })).status).toBe(401);
    expect((await request(app).delete(`/cases/${fakeId}`)).status).toBe(401);
    expect((await request(app).get(`/cases/${fakeId}/documents`)).status).toBe(401);
    expect((await request(app).post(`/cases/${fakeId}/ask`).send({ question: 'test question' })).status).toBe(401);
    expect((await request(app).post('/eval/run').send({})).status).toBe(401);
    expect((await request(app).get('/eval/runs')).status).toBe(401);
    expect((await request(app).get(`/eval/runs/${fakeId}`)).status).toBe(401);

    // Register, verify valid token works, then test revoked & expired rejection
    const reg = await request(app).post('/auth/register').send({
      display_name: 'Officer One',
      email: 'officer1@vericase.test',
      password: 'StrongPassword1',
    });
    expect(reg.status).toBe(201);
    const token1 = reg.body.session.token as string;
    expect((await request(app).get('/cases').set('Authorization', `Bearer ${token1}`)).status).toBe(200);

    // Revoke via logout -> immediately rejected
    expect((await request(app).post('/auth/logout').set('Authorization', `Bearer ${token1}`)).status).toBe(200);
    expect((await request(app).get('/cases').set('Authorization', `Bearer ${token1}`)).status).toBe(401);

    // New login -> expires after 1 hour TTL
    const login = await request(app).post('/auth/login').send({
      email: 'officer1@vericase.test',
      password: 'StrongPassword1',
    });
    const token2 = login.body.session.token as string;
    expect((await request(app).get('/cases').set('Authorization', `Bearer ${token2}`)).status).toBe(200);
    nowMs += 61 * 60 * 1000;
    expect((await request(app).get('/cases').set('Authorization', `Bearer ${token2}`)).status).toBe(401);
  });

  it('enforces strict cross-user case, document, storage, retrieval, eval, and legacy ownerless isolation', async () => {
    const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vericase-ts14-iso-'));
    tempDirs.push(uploadsDir);

    const db = createMultiUserInMemoryPool();
    const cfg = loadConfig({
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
      EVAL_PACING_MS: '0',
    });
    const embedder = new MockEmbeddingProvider(cfg.embeddingDim);
    const llm = new MockLlmProvider();
    const llmSpy = vi.spyOn(llm, 'generateGroundedAnswer');
    const embedQuerySpy = vi.spyOn(embedder, 'embedQuery');
    const storage = new LocalEvidenceStorage(uploadsDir);

    // Seed pre-auth legacy ownerless Case 042 & legacy eval_run (owner_user_id = null)
    const legacyCaseId = crypto.randomUUID();
    db.cases.set(legacyCaseId, {
      case_id: legacyCaseId,
      owner_user_id: null,
      title: SAMPLE_CASE_TITLE,
      description: 'Legacy pre-auth demo case',
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T00:00:00.000Z',
    });
    const legacyRunId = crypto.randomUUID();
    db.evalRuns.set(legacyRunId, {
      run_id: legacyRunId,
      owner_user_id: null,
      created_at: '2026-12-20T00:00:00.000Z',
      summary_json: JSON.stringify({ run_id: legacyRunId, case_id: legacyCaseId, case_title: SAMPLE_CASE_TITLE }),
      results: [],
    });

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder,
      llm,
      storage,
      ingestionBackoffBaseMs: 0,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    // Register User A and User B
    const regA = await request(app).post('/auth/register').send({
      display_name: 'Investigator Alpha',
      email: 'alpha@vericase.test',
      password: 'AlphaPassword1',
    });
    const regB = await request(app).post('/auth/register').send({
      display_name: 'Investigator Beta',
      email: 'beta@vericase.test',
      password: 'BetaPassword2',
    });
    const tokenA = regA.body.session.token as string;
    const tokenB = regB.body.session.token as string;
    const userAId = regA.body.user.user_id as string;
    const userBId = regB.body.user.user_id as string;

    // Legacy ownerless case & eval run are completely hidden from both new users
    expect((await request(app).get('/cases').set('Authorization', `Bearer ${tokenA}`)).body.cases).toHaveLength(0);
    expect((await request(app).get(`/cases/${legacyCaseId}`).set('Authorization', `Bearer ${tokenA}`)).status).toBe(404);
    expect((await request(app).get('/eval/runs').set('Authorization', `Bearer ${tokenA}`)).body.runs).toHaveLength(0);
    expect((await request(app).get(`/eval/runs/${legacyRunId}`).set('Authorization', `Bearer ${tokenA}`)).status).toBe(404);

    // User A creates Case A (attempting to spoof owner_user_id = userBId must be ignored!)
    const caseARes = await request(app)
      .post('/cases')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Alpha Secret Case', owner_user_id: userBId });
    expect(caseARes.status).toBe(201);
    const caseAId = caseARes.body.case_id as string;
    expect(db.cases.get(caseAId)!.owner_user_id).toBe(userAId);

    // User B creates Case B and uploads evidence
    const caseBRes = await request(app)
      .post('/cases')
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ title: 'Beta Confidential Case' });
    expect(caseBRes.status).toBe(201);
    const caseBId = caseBRes.body.case_id as string;

    const upB = await request(app)
      .post(`/cases/${caseBId}/documents`)
      .set('Authorization', `Bearer ${tokenB}`)
      .attach('files', Buffer.from('Beta confidential log: Badge #9901 entered North Vault at 03:15:00.', 'utf8'), 'beta_vault.log');
    expect(upB.status).toBe(201);
    const docBId = upB.body.results[0].document_id as string;
    await queue.waitForIdle();
    const docB = db.docs.get(docBId)!;
    expect(docB.status).toBe('INDEXED');

    // User A cannot see, read, rename, delete, upload to, retry, delete docs, or ask against Case B
    const listA = await request(app).get('/cases').set('Authorization', `Bearer ${tokenA}`);
    expect(listA.body.cases.map((c: { case_id: string }) => c.case_id)).toEqual([caseAId]);

    const getBAsA = await request(app).get(`/cases/${caseBId}`).set('Authorization', `Bearer ${tokenA}`);
    expect(getBAsA.status).toBe(404);
    expect(JSON.stringify(getBAsA.body)).not.toContain('Beta Confidential Case');

    expect(
      (await request(app).patch(`/cases/${caseBId}`).set('Authorization', `Bearer ${tokenA}`).send({ title: 'Stolen' })).status,
    ).toBe(404);
    expect(
      (await request(app).delete(`/cases/${caseBId}`).set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(404);
    expect(db.cases.has(caseBId)).toBe(true);
    expect(await storage.exists(docB.stored_name)).toBe(true);

    expect(
      (await request(app).get(`/cases/${caseBId}/documents`).set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/cases/${caseBId}/documents`)
          .set('Authorization', `Bearer ${tokenA}`)
          .attach('files', Buffer.from('Injected evidence from Alpha.', 'utf8'), 'evil.txt')
      ).status,
    ).toBe(404);
    expect(
      (await request(app).post(`/cases/${caseBId}/documents/${docBId}/retry`).set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(404);
    expect(
      (await request(app).delete(`/cases/${caseBId}/documents/${docBId}`).set('Authorization', `Bearer ${tokenA}`)).status,
    ).toBe(404);
    expect(db.docs.has(docBId)).toBe(true);
    expect(await storage.exists(docB.stored_name)).toBe(true);

    // Unauthorized ask on Case B returns 404 and NEVER invokes embedQuery or LLM generation
    llmSpy.mockClear();
    embedQuerySpy.mockClear();
    const askBAsA = await request(app)
      .post(`/cases/${caseBId}/ask`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ question: 'When did Badge #9901 enter the North Vault?' });
    expect(askBAsA.status).toBe(404);
    expect(embedQuerySpy).not.toHaveBeenCalled();
    expect(llmSpy).not.toHaveBeenCalled();

    // Authorized ask by User B on Case B succeeds
    const askBAsB = await request(app)
      .post(`/cases/${caseBId}/ask`)
      .set('Authorization', `Bearer ${tokenB}`)
      .send({ question: 'When did Badge #9901 enter the North Vault?' });
    expect(askBAsB.status).toBe(200);
    expect(askBAsB.body.citations[0].filename).toBe('beta_vault.log');

    // Sample loader creates separate private Case 042 workspaces for User A and User B (leaving legacy Case 042 untouched)
    const sampleA = await request(app).post('/cases/load-sample').set('Authorization', `Bearer ${tokenA}`);
    expect(sampleA.status).toBe(201);
    await queue.waitForIdle();
    const sampleACaseId = sampleA.body.case.case_id as string;
    expect(sampleACaseId).not.toBe(legacyCaseId);
    expect(db.cases.get(sampleACaseId)!.owner_user_id).toBe(userAId);

    const sampleB = await request(app).post('/cases/load-sample').set('Authorization', `Bearer ${tokenB}`);
    expect(sampleB.status).toBe(201);
    await queue.waitForIdle();
    const sampleBCaseId = sampleB.body.case.case_id as string;
    expect(sampleBCaseId).not.toBe(sampleACaseId);
    expect(sampleBCaseId).not.toBe(legacyCaseId);
    expect(db.cases.get(sampleBCaseId)!.owner_user_id).toBe(userBId);
    // Legacy ownerless Case 042 remains completely untouched
    expect(db.cases.get(legacyCaseId)!.owner_user_id).toBeNull();

    // User A runs evaluation on User A's Case 042 -> User B cannot list, read, or run eval on User A's case
    const evalA = await request(app)
      .post('/eval/run')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ case_id: sampleACaseId });
    expect(evalA.status).toBe(200);
    const runAId = evalA.body.run_id as string;
    expect(db.evalRuns.get(runAId)!.owner_user_id).toBe(userAId);

    expect((await request(app).get('/eval/runs').set('Authorization', `Bearer ${tokenA}`)).body.runs).toHaveLength(1);
    expect((await request(app).get('/eval/runs').set('Authorization', `Bearer ${tokenB}`)).body.runs).toHaveLength(0);
    expect((await request(app).get(`/eval/runs/${runAId}`).set('Authorization', `Bearer ${tokenB}`)).status).toBe(404);
    expect(
      (await request(app).post('/eval/run').set('Authorization', `Bearer ${tokenB}`).send({ case_id: sampleACaseId })).status,
    ).toBe(404);
  });

  it('Phase 3D-3A (M-02/L-01/L-02/L-03): authorizes uploads before Multer, blocks disabled users & cross-user FAILED retries, and enforces atomic owner-scoped doc delete', async () => {
    const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vericase-ts14-3a-'));
    tempDirs.push(uploadsDir);

    const db = createMultiUserInMemoryPool();
    const cfg = loadConfig({
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
      MAX_FILE_SIZE_MB: '1', // 1 MB limit to test oversized upload rejection cleanly
    });
    const storage = new LocalEvidenceStorage(uploadsDir);
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      storage,
      ingestionBackoffBaseMs: 0,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const regA = await request(app).post('/auth/register').send({
      display_name: 'User A Hardening',
      email: 'hardening-a@vericase.test',
      password: 'HardeningPassA1',
    });
    const regB = await request(app).post('/auth/register').send({
      display_name: 'User B Hardening',
      email: 'hardening-b@vericase.test',
      password: 'HardeningPassB2',
    });
    const tokenA = regA.body.session.token as string;
    const tokenB = regB.body.session.token as string;
    const userAId = regA.body.user.user_id as string;

    const caseAId = (
      await request(app).post('/cases').set('Authorization', `Bearer ${tokenA}`).send({ title: 'Case A Upload Guard' })
    ).body.case_id as string;
    const caseBId = (
      await request(app).post('/cases').set('Authorization', `Bearer ${tokenB}`).send({ title: 'Case B Upload Guard' })
    ).body.case_id as string;

    // 1. M-02 & L-01: Oversized (>1 MB) upload targeting foreign Case B or missing/invalid Case ID
    //    MUST fail at ownership check (404 ERR-13) BEFORE Multer buffers or returns 400 ERR-02!
    const oversizedBuf = Buffer.alloc(1.2 * 1024 * 1024, 'x');
    const foreignOversized = await request(app)
      .post(`/cases/${caseBId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', oversizedBuf, 'too_large.txt');
    expect(foreignOversized.status).toBe(404);
    expect(foreignOversized.body.error_id).toBe('ERR-13');

    const invalidIdOversized = await request(app)
      .post('/cases/not-a-uuid/documents')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', oversizedBuf, 'too_large.txt');
    expect(invalidIdOversized.status).toBe(404);
    expect(invalidIdOversized.body.error_id).toBe('ERR-13');

    // Authorized owner uploading oversized file still gets 400 ERR-02 from Multer
    const ownedOversized = await request(app)
      .post(`/cases/${caseAId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', oversizedBuf, 'too_large.txt');
    expect(ownedOversized.status).toBe(400);
    expect(ownedOversized.body.error_id).toBe('ERR-02');

    // 2. L-02: Cross-user retry of an actual FAILED foreign document is rejected (404) without changing status
    const upB = await request(app)
      .post(`/cases/${caseBId}/documents`)
      .set('Authorization', `Bearer ${tokenB}`)
      .attach('files', Buffer.from('User B failed doc content for retry isolation test.', 'utf8'), 'b_fail.txt');
    expect(upB.status).toBe(201);
    const docBId = upB.body.results[0].document_id as string;
    await queue.waitForIdle();
    const docB = db.docs.get(docBId)!;
    docB.status = 'FAILED';
    docB.error_message = 'Simulated indexing error';

    const crossRetry = await request(app)
      .post(`/cases/${caseBId}/documents/${docBId}/retry`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(crossRetry.status).toBe(404);
    expect(crossRetry.body.error_id).toBe('ERR-14');
    expect(db.docs.get(docBId)!.status).toBe('FAILED');

    // 3. L-03: Atomic owner-scoped DELETE removes owned doc & object, rejects foreign doc cleanly
    const foreignDel = await request(app)
      .delete(`/cases/${caseBId}/documents/${docBId}`)
      .set('Authorization', `Bearer ${tokenA}`);
    expect(foreignDel.status).toBe(404);
    expect(db.docs.has(docBId)).toBe(true);
    expect(await storage.exists(docB.stored_name)).toBe(true);

    const ownedDel = await request(app)
      .delete(`/cases/${caseBId}/documents/${docBId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(ownedDel.status).toBe(200);
    expect(db.docs.has(docBId)).toBe(false);
    expect(await storage.exists(docB.stored_name)).toBe(false);

    // 4. L-02: Disabled user with an otherwise valid non-expired session is rejected with 401
    db.users.get(userAId)!.status = 'DISABLED';
    const disabledMe = await request(app).get('/auth/me').set('Authorization', `Bearer ${tokenA}`);
    expect(disabledMe.status).toBe(401);
    const disabledCases = await request(app).get('/cases').set('Authorization', `Bearer ${tokenA}`);
    expect(disabledCases.status).toBe(401);

    // 5. L-02: Production config strictly rejects testAuthUser helper
    expect(() =>
      createApp({
        pool: db.pool,
        cfg: loadConfig({ NODE_ENV: 'production', EMBEDDING_DIM: '64' }),
        embedder: new MockEmbeddingProvider(64),
        llm: new MockLlmProvider(),
        testAuthUser: TEST_AUTH_USER,
      }),
    ).toThrow(/strictly forbidden outside NODE_ENV=test/);
  });

  it('Phase 3D-3A (M-01): direct RetrievalRepository, HybridRetrievalService, AnsweringService, and EvalService fail closed without ownerUserId and isolate SQL queries', async () => {
    const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vericase-ts14-m01-'));
    tempDirs.push(uploadsDir);

    const db = createMultiUserInMemoryPool();
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const embedder = new MockEmbeddingProvider(cfg.embeddingDim);
    const llm = new MockLlmProvider();
    const storage = new LocalEvidenceStorage(uploadsDir);

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder,
      llm,
      storage,
      ingestionBackoffBaseMs: 0,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const regA = await request(app).post('/auth/register').send({
      display_name: 'Direct Repo A',
      email: 'direct-a@vericase.test',
      password: 'DirectPassA1',
    });
    const regB = await request(app).post('/auth/register').send({
      display_name: 'Direct Repo B',
      email: 'direct-b@vericase.test',
      password: 'DirectPassB2',
    });
    const tokenA = regA.body.session.token as string;
    const tokenB = regB.body.session.token as string;
    const userAId = regA.body.user.user_id as string;
    const userBId = regB.body.user.user_id as string;

    const caseAId = (
      await request(app).post('/cases').set('Authorization', `Bearer ${tokenA}`).send({ title: 'Direct Case A' })
    ).body.case_id as string;
    const caseBId = (
      await request(app).post('/cases').set('Authorization', `Bearer ${tokenB}`).send({ title: 'Direct Case B' })
    ).body.case_id as string;

    await request(app)
      .post(`/cases/${caseAId}/documents`)
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('files', Buffer.from('Alpha unique evidence token ALPHA_KEY_7711.', 'utf8'), 'a.txt');
    await request(app)
      .post(`/cases/${caseBId}/documents`)
      .set('Authorization', `Bearer ${tokenB}`)
      .attach('files', Buffer.from('Beta unique evidence token BETA_KEY_8822.', 'utf8'), 'b.txt');
    await queue.waitForIdle();

    const retrievalRepo = new RetrievalRepository(db.pool);
    const hybrid = new HybridRetrievalService(retrievalRepo, embedder, cfg);
    const docRepo = new DocumentRepository(db.pool);
    const caseRepo = new CaseRepository(db.pool);
    const answering = new AnsweringService(caseRepo, docRepo, hybrid, llm, cfg);
    const evalRepo = new EvalRepository(db.pool);
    const evalService = new EvalService(db.pool, caseRepo, docRepo, answering, evalRepo, cfg, {
      embeddingModelId: embedder.modelId,
      llmModelId: llm.modelId,
    });

    const vec = await embedder.embedQuery('ALPHA_KEY_7711');

    // Owner A retrieves Case A directly; receives [] for Case B
    const ownVec = await retrievalRepo.searchByVector(caseAId, vec, 5, userAId);
    expect(ownVec.length).toBeGreaterThan(0);
    const foreignVec = await retrievalRepo.searchByVector(caseBId, vec, 5, userAId);
    expect(foreignVec).toEqual([]);

    const ownFts = await retrievalRepo.searchByFullText(caseAId, 'ALPHA_KEY_7711', 5, userAId);
    expect(ownFts.length).toBeGreaterThan(0);
    const foreignFts = await retrievalRepo.searchByFullText(caseBId, 'BETA_KEY_8822', 5, userAId);
    expect(foreignFts).toEqual([]);

    // Owner B retrieves Case B directly
    expect((await retrievalRepo.searchByFullText(caseBId, 'BETA_KEY_8822', 5, userBId)).length).toBeGreaterThan(0);

    // Missing/empty ownerUserId fails closed across every service & repository entry point
    await expect(retrievalRepo.searchByVector(caseAId, vec, 5, '')).rejects.toThrow(/Owner user identity is required/);
    await expect(retrievalRepo.searchByFullText(caseAId, 'ALPHA', 5, '   ')).rejects.toThrow(/Owner user identity is required/);
    await expect(hybrid.retrieve(caseAId, 'ALPHA_KEY_7711', '')).rejects.toThrow(/Owner user identity is required/);
    await expect(answering.ask(caseAId, 'ALPHA_KEY_7711', '')).rejects.toThrow(/Owner user identity is required/);
    await expect(evalService.runEvaluation(caseAId, '')).rejects.toThrow(/Owner user identity is required/);
    await expect(evalService.listRuns(20, '')).rejects.toThrow(/Owner user identity is required/);
    await expect(evalService.getRun(crypto.randomUUID(), '')).rejects.toThrow(/Owner user identity is required/);
  });

  it('Phase 3D-3C (L-01/L-02/L-03): removes unscoped repository methods, blocks direct AnsweringService before embedding, and guards SampleCaseLoader before DB/storage', async () => {
    const uploadsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vericase-ts14-3c-'));
    tempDirs.push(uploadsDir);

    const db = createMultiUserInMemoryPool();
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const embedder = new MockEmbeddingProvider(cfg.embeddingDim);
    const llm = new MockLlmProvider();
    const storage = new LocalEvidenceStorage(uploadsDir);

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder,
      llm,
      storage,
      ingestionBackoffBaseMs: 0,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    // Register User A and User B
    const regA = await request(app).post('/auth/register').send({
      display_name: 'Hardening3C A',
      email: 'h3c-a@vericase.test',
      password: 'Hardening3CPassA1',
    });
    const regB = await request(app).post('/auth/register').send({
      display_name: 'Hardening3C B',
      email: 'h3c-b@vericase.test',
      password: 'Hardening3CPassB2',
    });
    const tokenA = regA.body.session.token as string;
    const tokenB = regB.body.session.token as string;
    const userAId = regA.body.user.user_id as string;
    const userBId = regB.body.user.user_id as string;

    // Seed legacy ownerless Case 042 & legacy eval run
    const legacyCaseId = crypto.randomUUID();
    db.cases.set(legacyCaseId, {
      case_id: legacyCaseId,
      owner_user_id: null,
      title: SAMPLE_CASE_TITLE,
      description: 'Legacy ownerless case',
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T00:00:00.000Z',
    });

    const caseRepo = new CaseRepository(db.pool);
    const docRepo = new DocumentRepository(db.pool);
    const evalRepo = new EvalRepository(db.pool);

    // 1. L-01: Obsolete unscoped repository methods are removed
    expect('list' in caseRepo).toBe(false);
    expect('findById' in caseRepo).toBe(false);
    expect('update' in caseRepo).toBe(false);
    expect('delete' in caseRepo).toBe(false);
    expect('deleteWithStoredNames' in caseRepo).toBe(false);
    expect('listByCase' in docRepo).toBe(false);
    expect('findById' in docRepo).toBe(false);
    expect('delete' in docRepo).toBe(false);
    expect('deleteAndReturn' in docRepo).toBe(false);
    expect('listRuns' in evalRepo).toBe(false);
    expect('getRunById' in evalRepo).toBe(false);

    // Owner-scoped repository methods fail closed on blank ownerUserId and isolate legacy/foreign data
    await expect(caseRepo.listByOwner('')).rejects.toThrow(/Owner user identity is required/);
    await expect(caseRepo.findOwnedById(legacyCaseId, '   ')).rejects.toThrow(/Owner user identity is required/);
    await expect(docRepo.listOwnedByCase(legacyCaseId, '')).rejects.toThrow(/Owner user identity is required/);
    await expect(evalRepo.listRunsByOwner('')).rejects.toThrow(/Owner user identity is required/);
    expect(await caseRepo.findOwnedById(legacyCaseId, userAId)).toBeNull();
    expect(await docRepo.listOwnedByCase(legacyCaseId, userAId)).toEqual([]);

    // 2. L-02: Direct AnsweringService verifies ownership BEFORE doc enumeration, embedding, or LLM generation
    const caseBWithDocId = (
      await request(app).post('/cases').set('Authorization', `Bearer ${tokenB}`).send({ title: 'User B Indexed Case' })
    ).body.case_id as string;
    const caseBEmptyId = (
      await request(app).post('/cases').set('Authorization', `Bearer ${tokenB}`).send({ title: 'User B Empty Case' })
    ).body.case_id as string;

    await request(app)
      .post(`/cases/${caseBWithDocId}/documents`)
      .set('Authorization', `Bearer ${tokenB}`)
      .attach('files', Buffer.from('Badge #9911 entered South Vault at 04:20:00 with BETA_SECRET_9911.', 'utf8'), 'secret_b.txt');
    await queue.waitForIdle();

    const retrievalRepo = new RetrievalRepository(db.pool);
    const hybrid = new HybridRetrievalService(retrievalRepo, embedder, cfg);
    const answering = new AnsweringService(caseRepo, docRepo, hybrid, llm, cfg);

    const embedSpy = vi.spyOn(embedder, 'embedQuery');
    const llmSpy = vi.spyOn(llm, 'generateGroundedAnswer');
    const listDocsSpy = vi.spyOn(docRepo, 'listOwnedByCase');

    // User A calling AnsweringService directly on BOTH an indexed foreign case and an empty foreign case
    // receives the identical 404 ERR-13 response — zero doc enumeration, zero embedder, zero LLM calls!
    await expect(answering.ask(caseBWithDocId, 'What is BETA_SECRET_9911?', userAId)).rejects.toMatchObject({
      statusCode: 404,
      errorId: 'ERR-13',
    });
    await expect(answering.ask(caseBEmptyId, 'What is BETA_SECRET_9911?', userAId)).rejects.toMatchObject({
      statusCode: 404,
      errorId: 'ERR-13',
    });
    expect(listDocsSpy).not.toHaveBeenCalled();
    expect(embedSpy).not.toHaveBeenCalled();
    expect(llmSpy).not.toHaveBeenCalled();

    // Valid owner B calling AnsweringService directly succeeds normally
    const ownAns = await answering.ask(caseBWithDocId, 'When did Badge #9911 enter South Vault?', userBId);
    expect(ownAns.status).toBe('ANSWERED');
    expect(ownAns.citations[0].filename).toBe('secret_b.txt');

    // 3. L-03: SampleCaseLoader fails closed on missing/blank/invalid ownerUserId BEFORE any DB or storage access
    const poolQuerySpy = vi.spyOn(db.pool, 'query');
    const storagePutSpy = vi.spyOn(storage, 'putObject');
    const loader = new SampleCaseLoader(db.pool, caseRepo, docRepo, queue, cfg, storage);

    poolQuerySpy.mockClear();
    storagePutSpy.mockClear();
    await expect(loader.loadSample('')).rejects.toMatchObject({
      statusCode: 401,
      errorId: 'ERR-AUTH-REQUIRED',
    });
    await expect(loader.loadSample('   ')).rejects.toMatchObject({
      statusCode: 401,
      errorId: 'ERR-AUTH-REQUIRED',
    });
    await expect(loader.loadSample('not-a-valid-uuid')).rejects.toMatchObject({
      statusCode: 401,
      errorId: 'ERR-AUTH-REQUIRED',
    });
    expect(poolQuerySpy).not.toHaveBeenCalled();
    expect(storagePutSpy).not.toHaveBeenCalled();

    // Valid owner A loads sample -> idempotent second call returns READY -> owner B gets separate isolated case
    const loadA1 = await loader.loadSample(userAId);
    expect(loadA1.httpStatus).toBe(201);
    expect(loadA1.case.case_id).not.toBe(legacyCaseId);
    await queue.waitForIdle();

    const loadA2 = await loader.loadSample(userAId);
    expect(loadA2.httpStatus).toBe(200);
    expect(loadA2.status).toBe('READY');
    expect(loadA2.already_loaded).toBe(true);
    expect(loadA2.case.case_id).toBe(loadA1.case.case_id);

    const loadB1 = await loader.loadSample(userBId);
    expect(loadB1.httpStatus).toBe(201);
    expect(loadB1.case.case_id).not.toBe(loadA1.case.case_id);
    expect(loadB1.case.case_id).not.toBe(legacyCaseId);
    await queue.waitForIdle();

    // Legacy ownerless Case 042 remains completely untouched
    expect(db.cases.get(legacyCaseId)!.owner_user_id).toBeNull();
  });
});
