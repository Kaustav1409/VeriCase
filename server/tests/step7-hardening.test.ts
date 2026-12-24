import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { SAMPLE_FILENAMES } from '../src/cases/sample-loader.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
import { safeUnlinkStoredFile } from '../src/ingestion/storage.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { TEST_AUTH_USER } from './test-auth.js';

interface StoredCase {
  case_id: string;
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

function parseVector(raw: unknown): number[] {
  if (typeof raw !== 'string') return [];
  return raw
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((x) => Number(x));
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
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

function createHardeningInMemoryPool() {
  const cases = new Map<string, StoredCase>();
  const docs = new Map<string, StoredDoc>();
  const segs = new Map<string, StoredSeg>();
  const advisoryLockLog: string[] = [];

  async function execute<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) {
      advisoryLockLog.push(String(params[0] ?? ''));
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO cases')) {
      const now = new Date().toISOString();
      const row: StoredCase = {
        case_id: String(params[0]),
        title: String(params[1]),
        description: String(params[2]),
        created_at: now,
        updated_at: now,
      };
      cases.set(row.case_id, row);
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('UPDATE cases SET title = COALESCE')) {
      const id = String(params[0]);
      const existing = cases.get(id);
      if (!existing) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      const updated: StoredCase = {
        ...existing,
        title: params[1] !== null && params[1] !== undefined ? String(params[1]) : existing.title,
        description:
          params[2] !== null && params[2] !== undefined ? String(params[2]) : existing.description,
        updated_at: new Date(Date.now() + 1000).toISOString(),
      };
      cases.set(id, updated);
      return { rows: [updated as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id FROM cases WHERE case_id = $1')) {
      const c = cases.get(String(params[0]));
      return { rows: (c ? [{ case_id: c.case_id }] : []) as unknown as T[], rowCount: c ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM cases WHERE case_id = $1')) {
      const id = String(params[0]);
      const existed = cases.delete(id);
      for (const [k, d] of docs) if (d.case_id === id) docs.delete(k);
      for (const [k, s] of segs) if (s.case_id === id) segs.delete(k);
      return { rows: [], rowCount: existed ? 1 : 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT c.case_id') && sql.includes('WHERE c.case_id = $1')) {
      const c = cases.get(String(params[0]));
      if (!c) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      const cd = [...docs.values()].filter((d) => d.case_id === c.case_id);
      return {
        rows: [
          {
            ...c,
            document_count: cd.length,
            indexed_count: cd.filter((d) => d.status === 'INDEXED').length,
          } as unknown as T,
        ],
        rowCount: 1,
      } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT c.case_id') && sql.includes('GROUP BY c.case_id')) {
      const rows = [...cases.values()].map((c) => {
        const cd = [...docs.values()].filter((d) => d.case_id === c.case_id);
        return {
          ...c,
          document_count: cd.length,
          indexed_count: cd.filter((d) => d.status === 'INDEXED').length,
        };
      });
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT stored_name FROM documents WHERE case_id = $1')) {
      const rows = [...docs.values()]
        .filter((d) => d.case_id === String(params[0]))
        .map((d) => ({ stored_name: d.stored_name }));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes')) {
      const total = [...docs.values()]
        .filter((d) => d.case_id === String(params[0]))
        .reduce((acc, d) => acc + d.size_bytes, 0);
      return { rows: [{ total_bytes: String(total) } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO documents')) {
      const targetCaseId = String(params[1]);
      if (!cases.has(targetCaseId)) {
        const fkErr = new Error('insert or update on table "documents" violates foreign key constraint') as Error & {
          code: string;
        };
        fkErr.code = '23503';
        throw fkErr;
      }
      const row: StoredDoc = {
        document_id: String(params[0]),
        case_id: String(params[1]),
        filename: String(params[2]),
        stored_name: String(params[3]),
        mime_type: String(params[4]),
        size_bytes: Number(params[5]),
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
    if (
      sql.startsWith('SELECT * FROM documents WHERE case_id = $1 AND document_id = $2') ||
      (sql.startsWith('SELECT d.* FROM documents d INNER JOIN cases c') &&
        sql.includes('d.document_id = $2'))
    ) {
      const d = docs.get(String(params[1]));
      const rows = d && d.case_id === String(params[0]) ? [d] : [];
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (
      sql.startsWith('SELECT * FROM documents WHERE case_id = $1') ||
      sql.startsWith('SELECT d.* FROM documents d INNER JOIN cases c')
    ) {
      const rows = [...docs.values()].filter((d) => d.case_id === String(params[0]));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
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
      return { rows: [], rowCount: d ? 1 : 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('UPDATE documents SET status = $3')) {
      const d = docs.get(String(params[1]));
      if (d && d.case_id === String(params[0])) {
        d.status = String(params[2]);
        if (params[3] !== null && params[3] !== undefined) d.error_message = String(params[3]);
        if (params[4] !== null && params[4] !== undefined) d.segment_count = Number(params[4]);
      }
      return { rows: [], rowCount: d ? 1 : 0 } as unknown as QueryResult<T>;
    }
    if (
      sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2 RETURNING stored_name') ||
      sql.startsWith('DELETE FROM documents d USING cases c')
    ) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      docs.delete(d.document_id);
      for (const [k, s] of segs) if (s.document_id === d.document_id) segs.delete(k);
      return { rows: [{ stored_name: d.stored_name } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM segments WHERE case_id = $1 AND document_id = $2')) {
      for (const [k, s] of segs) {
        if (s.case_id === String(params[0]) && s.document_id === String(params[1])) {
          segs.delete(k);
        }
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO segments')) {
      const seg: StoredSeg = {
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
        embedding: parseVector(params[10]),
      };
      segs.set(seg.segment_id, seg);
      return { rows: [], rowCount: 1 } as QueryResult<T>;
    }
    // Vector search strictly scoped by s.case_id = $1
    if (sql.includes('AS similarity')) {
      const caseId = String(params[0]);
      const qVec = parseVector(params[1]);
      const limit = Number(params[2]);
      const rows = [...segs.values()]
        .filter((s) => s.case_id === caseId && docs.get(s.document_id)?.status === 'INDEXED')
        .map((s) => ({
          segment_id: s.segment_id,
          case_id: s.case_id,
          document_id: s.document_id,
          filename: docs.get(s.document_id)!.filename,
          chunk_index: s.chunk_index,
          content: s.content,
          page_number: s.page_number,
          line_start: s.line_start,
          line_end: s.line_end,
          char_start: s.char_start,
          char_end: s.char_end,
          similarity: cosineSim(s.embedding, qVec),
        }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    // FTS search strictly scoped by s.case_id = $1
    if (sql.includes('AS fts_rank')) {
      const caseId = String(params[0]);
      const rawTerms = String(params[1])
        .split(/\s+OR\s+|\s+/i)
        .map((t) => t.replace(/[^a-z0-9_]/gi, '').toLowerCase())
        .filter((t) => t.length >= 2);
      const limit = Number(params[2]);
      const rows = [...segs.values()]
        .filter((s) => s.case_id === caseId && docs.get(s.document_id)?.status === 'INDEXED')
        .map((s) => {
          const lower = s.content.toLowerCase();
          const hits = rawTerms.filter((t) => lower.includes(t)).length;
          return { seg: s, hits };
        })
        .filter((x) => x.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .slice(0, limit)
        .map(({ seg: s, hits }) => ({
          segment_id: s.segment_id,
          case_id: s.case_id,
          document_id: s.document_id,
          filename: docs.get(s.document_id)!.filename,
          chunk_index: s.chunk_index,
          content: s.content,
          page_number: s.page_number,
          line_start: s.line_start,
          line_end: s.line_end,
          char_start: s.char_start,
          char_end: s.char_end,
          fts_rank: hits,
        }));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in Step 7.4 hardening test double: ${sql}`);
  }

  const client = { query: execute, release: () => undefined } as unknown as PoolClient;
  const pool = { query: execute, connect: async () => client } as unknown as Pool;
  return { pool, cases, docs, segs, advisoryLockLog };
}

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of tempDirs) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Step 7.4 — FR-01 PATCH /cases/:id', () => {
  it('supports partial updates, full updates, validation errors, and 404 ERR-13', async () => {
    const uploadsDir = await makeTempDir('vericase-step7-patch-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createHardeningInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    const created = await request(app)
      .post('/cases')
      .send({ title: 'Original Title', description: 'Original Description' });
    expect(created.status).toBe(201);
    const caseId = created.body.case_id as string;

    // Partial update: title only preserves description
    const patchTitle = await request(app)
      .patch(`/cases/${caseId}`)
      .send({ title: 'Updated Case Title' });
    expect(patchTitle.status).toBe(200);
    expect(patchTitle.body.title).toBe('Updated Case Title');
    expect(patchTitle.body.description).toBe('Original Description');

    // Partial update: description only preserves updated title
    const patchDesc = await request(app)
      .patch(`/cases/${caseId}`)
      .send({ description: 'Refined forensic scope' });
    expect(patchDesc.status).toBe(200);
    expect(patchDesc.body.title).toBe('Updated Case Title');
    expect(patchDesc.body.description).toBe('Refined forensic scope');

    // Invalid inputs -> 400 ERR-VALIDATION
    const emptyPatch = await request(app).patch(`/cases/${caseId}`).send({});
    expect(emptyPatch.status).toBe(400);
    expect(emptyPatch.body.error_id).toBe('ERR-VALIDATION');

    const shortTitle = await request(app).patch(`/cases/${caseId}`).send({ title: 'ab' });
    expect(shortTitle.status).toBe(400);
    expect(shortTitle.body.error_id).toBe('ERR-VALIDATION');

    const extraField = await request(app)
      .patch(`/cases/${caseId}`)
      .send({ title: 'Valid Title', case_id: 'tampered' });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error_id).toBe('ERR-VALIDATION');

    // Missing or invalid UUID -> 404 ERR-13
    const badUuid = await request(app).patch('/cases/not-a-uuid').send({ title: 'Valid Title' });
    expect(badUuid.status).toBe(404);
    expect(badUuid.body.error_id).toBe('ERR-13');

    const missing = await request(app)
      .patch(`/cases/${crypto.randomUUID()}`)
      .send({ title: 'Valid Title' });
    expect(missing.status).toBe(404);
    expect(missing.body.error_id).toBe('ERR-13');
  });
});

describe('Step 7.4 — Safe DELETE /cases/:id Cleanup, Queue Cancel & ERR-12', () => {
  it('deletes Case A DB rows + disk files without touching Case B, and surfaces ERR-12 on real unlink failure or unsafe path', async () => {
    const uploadsDir = await makeTempDir('vericase-step7-delete-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createHardeningInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseA = (await request(app).post('/cases').send({ title: 'Case Alpha' })).body.case_id as string;
    const caseB = (await request(app).post('/cases').send({ title: 'Case Beta' })).body.case_id as string;

    await request(app)
      .post(`/cases/${caseA}/documents`)
      .attach('files', Buffer.from('Alpha secret log line 1', 'utf8'), {
        filename: 'alpha.txt',
        contentType: 'text/plain',
      });
    await request(app)
      .post(`/cases/${caseB}/documents`)
      .attach('files', Buffer.from('Beta secret log line 1', 'utf8'), {
        filename: 'beta.txt',
        contentType: 'text/plain',
      });
    await queue.waitForIdle();

    const docA = [...db.docs.values()].find((d) => d.case_id === caseA)!;
    const docB = [...db.docs.values()].find((d) => d.case_id === caseB)!;
    const pathA = path.join(uploadsDir, docA.stored_name);
    const pathB = path.join(uploadsDir, docB.stored_name);

    // Delete Case A -> unlinks pathA, preserves pathB and Case B DB records
    const delA = await request(app).delete(`/cases/${caseA}`);
    expect(delA.status).toBe(200);
    expect(delA.body).toEqual({ deleted: true, case_id: caseA });
    await expect(fs.access(pathA)).rejects.toThrow();
    await expect(fs.access(pathB)).resolves.toBeUndefined();
    expect(db.cases.has(caseB)).toBe(true);
    expect([...db.docs.values()].filter((d) => d.case_id === caseB)).toHaveLength(1);

    // Simulate EACCES unlink failure on Case B -> DB removed, returns 500 ERR-12 (never false 200)
    const unlinkSpy = vi.spyOn(fs, 'unlink').mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    );
    const delB = await request(app).delete(`/cases/${caseB}`);
    unlinkSpy.mockRestore();

    expect(delB.status).toBe(500);
    expect(delB.body.error_id).toBe('ERR-12');
    expect(delB.body.database_deleted).toBe(true);
    expect(delB.body.failed_cleanup_count).toBe(1);
    expect(db.cases.has(caseB)).toBe(false);

    // Path-traversal stored_name is refused by safeUnlinkStoredFile and never touches outside files
    const outsideFile = path.join(path.dirname(uploadsDir), `outside-${crypto.randomUUID()}.txt`);
    await fs.writeFile(outsideFile, 'DO NOT DELETE');
    try {
      const traversalRes = await safeUnlinkStoredFile(uploadsDir, `../${path.basename(outsideFile)}`);
      expect(traversalRes).toEqual({ ok: false, reason: 'unsafe_path' });
      await expect(fs.access(outsideFile)).resolves.toBeUndefined();
    } finally {
      await fs.unlink(outsideFile).catch(() => undefined);
    }
  });
});

describe('Step 7.4 — TS-12 Adversarial Cross-Case Isolation', () => {
  it('blocks cross-case retrieval, ask citations/excerpts, retry, delete, and eval access', async () => {
    const uploadsDir = await makeTempDir('vericase-step7-ts12-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      VECTOR_MIN_SIM: '0.85',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createHardeningInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseA = (await request(app).post('/cases').send({ title: 'Isolation Case A' })).body.case_id as string;
    const caseB = (await request(app).post('/cases').send({ title: 'Isolation Case B' })).body.case_id as string;

    await request(app)
      .post(`/cases/${caseA}/documents`)
      .attach('files', Buffer.from('Alpha Vault Code 9911 recorded at North Gate.', 'utf8'), {
        filename: 'alpha_vault.txt',
        contentType: 'text/plain',
      });
    await request(app)
      .post(`/cases/${caseB}/documents`)
      .attach('files', Buffer.from('Beta Cipher Key 7744 recorded at South Dock.', 'utf8'), {
        filename: 'beta_cipher.txt',
        contentType: 'text/plain',
      });
    await queue.waitForIdle();

    const docB = [...db.docs.values()].find((d) => d.case_id === caseB)!;

    // 1. Ask Case A for Case B's exact secret -> must ABSTAIN with zero Case B citations/excerpts
    const askAForB = await request(app)
      .post(`/cases/${caseA}/ask`)
      .send({ question: 'What is Beta Cipher Key 7744 at South Dock?' });
    expect(askAForB.status).toBe(200);
    expect(askAForB.body.status).toBe('ABSTAINED');
    expect(askAForB.body.citations).toEqual([]);
    expect(askAForB.body.excerpts).toEqual([]);
    expect(askAForB.body.answer_text).not.toContain('7744');

    // 2. Cross-case retry & delete using Case A's route with Case B's document_id -> 404 ERR-14
    const crossRetry = await request(app).post(`/cases/${caseA}/documents/${docB.document_id}/retry`);
    expect(crossRetry.status).toBe(404);
    expect(crossRetry.body.error_id).toBe('ERR-14');

    const crossDelete = await request(app).delete(`/cases/${caseA}/documents/${docB.document_id}`);
    expect(crossDelete.status).toBe(404);
    expect(crossDelete.body.error_id).toBe('ERR-14');
    expect(db.docs.has(docB.document_id)).toBe(true);

    // 3. Eval isolation: even if Case B has all 6 sample filenames indexed, running /eval/run on Case A must fail ERR-10
    for (const filename of SAMPLE_FILENAMES) {
      const id = crypto.randomUUID();
      db.docs.set(id, {
        document_id: id,
        case_id: caseB,
        filename,
        stored_name: `${id}-${filename}`,
        mime_type: 'text/plain',
        size_bytes: 100,
        status: 'INDEXED',
        error_message: null,
        page_count: null,
        segment_count: 1,
        uploaded_at: new Date().toISOString(),
        indexed_at: new Date().toISOString(),
      });
    }
    const evalCaseA = await request(app).post('/eval/run').send({ case_id: caseA });
    expect(evalCaseA.status).toBe(400);
    expect(evalCaseA.body.error_id).toBe('ERR-10');
  });
});

describe('Step 7.4 — TS-13 Security, Validation, Secret Redaction & CORS_ORIGIN', () => {
  it('blocks disguised binaries, NUL bytes, path-traversal filenames, malformed ask payloads, and redacts internal errors', async () => {
    const uploadsDir = await makeTempDir('vericase-step7-ts13-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createHardeningInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseId = (await request(app).post('/cases').send({ title: 'Security Test Case' })).body.case_id as string;

    // 1. Disguised PNG as .txt + NUL byte text -> rejected with ERR-01
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const badUpload = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', pngHeader, { filename: 'spoof.txt', contentType: 'text/plain' })
      .attach('files', Buffer.from('hello\0world', 'utf8'), { filename: 'nul.txt', contentType: 'text/plain' });
    expect(badUpload.status).toBe(201);
    expect(badUpload.body.results[0].status).toBe('REJECTED');
    expect(badUpload.body.results[0].error_id).toBe('ERR-01');
    expect(badUpload.body.results[1].status).toBe('REJECTED');
    expect(badUpload.body.results[1].error_id).toBe('ERR-01');

    // 2. Path-traversal filename sanitized & stored strictly inside uploadsDir under UUID
    const traversalUpload = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', Buffer.from('Legitimate log entry line 1', 'utf8'), {
        filename: '../../etc/passwd.txt',
        contentType: 'text/plain',
      });
    expect(traversalUpload.status).toBe(201);
    expect(traversalUpload.body.results[0].status).toBe('QUEUED');
    expect(traversalUpload.body.results[0].filename).not.toContain('..');
    expect(traversalUpload.body.results[0].filename).not.toContain('/');
    await queue.waitForIdle();

    // 3. Malformed /ask payload -> 400 ERR-11
    const blankAsk = await request(app).post(`/cases/${caseId}/ask`).send({ question: '  ' });
    expect(blankAsk.status).toBe(400);
    expect(blankAsk.body.error_id).toBe('ERR-11');

    const longAsk = await request(app)
      .post(`/cases/${caseId}/ask`)
      .send({ question: 'a'.repeat(1001) });
    expect(longAsk.status).toBe(400);
    expect(longAsk.body.error_id).toBe('ERR-11');

    // 4. Secret/stack redaction on unhandled internal error
    const secretPool = {
      query: async () => {
        throw new Error(
          'DB crash: postgres://admin:SuperSecretPass@ep-test.neon.tech/db key=AIzaSyFakeSecretKey123456789012345',
        );
      },
      connect: async () => {
        throw new Error('Connection failed');
      },
    } as unknown as Pool;
    const leakyApp = createApp({
      pool: secretPool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const errRes = await request(leakyApp).get('/cases');
    expect(errRes.status).toBe(500);
    expect(errRes.body.error_id).toBe('ERR-INTERNAL');
    const serialized = JSON.stringify(errRes.body);
    expect(serialized).not.toContain('SuperSecretPass');
    expect(serialized).not.toContain('AIzaSyFakeSecretKey');
    expect(serialized).not.toContain('neon.tech');
  });

  it('enforces CORS_ORIGIN allowlist in dev and restrictive mode in production', async () => {
    const db = createHardeningInMemoryPool();

    // Dev default allows http://localhost:5173 and blocks untrusted origins
    const devApp = createApp({
      pool: db.pool,
      cfg: loadConfig({ NODE_ENV: 'development', EMBEDDING_DIM: '64' }),
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
    });
    const allowedDev = await request(devApp).get('/health').set('Origin', 'http://localhost:5173');
    expect(allowedDev.headers['access-control-allow-origin']).toBe('http://localhost:5173');

    const blockedDev = await request(devApp).get('/health').set('Origin', 'https://evil.example');
    expect(blockedDev.headers['access-control-allow-origin']).toBeUndefined();

    // Production with unset CORS_ORIGIN never emits wildcard *
    const prodNoCorsApp = createApp({
      pool: db.pool,
      cfg: loadConfig({ NODE_ENV: 'production', EMBEDDING_DIM: '64' }),
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
    });
    const prodBlocked = await request(prodNoCorsApp)
      .get('/health')
      .set('Origin', 'http://localhost:5173');
    expect(prodBlocked.headers['access-control-allow-origin']).toBeUndefined();

    // Production with explicit CORS_ORIGIN allows listed origin only
    const prodCorsApp = createApp({
      pool: db.pool,
      cfg: loadConfig({
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://vericase.example,https://demo.vericase.example',
        EMBEDDING_DIM: '64',
      }),
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
    });
    const prodAllowed = await request(prodCorsApp)
      .get('/health')
      .set('Origin', 'https://vericase.example');
    expect(prodAllowed.headers['access-control-allow-origin']).toBe('https://vericase.example');

    const prodUnlisted = await request(prodCorsApp)
      .get('/health')
      .set('Origin', 'https://other.example');
    expect(prodUnlisted.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('Step 7.5 — M-01 Concurrent Upload/Delete Serialization & L-01 Queue Cancel / Single-Doc ERR-12', () => {
  it('M-01: serializes DELETE /cases/:id with POST /cases/:id/documents using the same advisory lock key and leaves no orphaned files', async () => {
    const uploadsDir = await makeTempDir('vericase-step75-m01-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createHardeningInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseId = (await request(app).post('/cases').send({ title: 'Concurrent Delete Case' }))
      .body.case_id as string;

    // Seed one existing document
    await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', Buffer.from('Initial evidence line 1', 'utf8'), {
        filename: 'initial.txt',
        contentType: 'text/plain',
      });
    await queue.waitForIdle();

    // Clear lock log and fire DELETE /cases/:id concurrently with a new upload
    db.advisoryLockLog.length = 0;
    const [delRes, uploadRes] = await Promise.all([
      request(app).delete(`/cases/${caseId}`),
      request(app)
        .post(`/cases/${caseId}/documents`)
        .attach('files', Buffer.from('Concurrent upload line 1', 'utf8'), {
          filename: 'concurrent.txt',
          contentType: 'text/plain',
        }),
    ]);
    await queue.waitForIdle();

    expect(delRes.status).toBe(200);
    // DELETE acquired pg_advisory_xact_lock with the exact same caseId key used by createWithinCaseQuota
    expect(db.advisoryLockLog).toContain(caseId);
    // Case and all document rows are gone
    expect(db.cases.has(caseId)).toBe(false);
    expect([...db.docs.values()].filter((d) => d.case_id === caseId)).toHaveLength(0);
    // Upload either saw 404/500 (if DELETE ran first) or 201 before DELETE cleaned it up;
    // in either ordering when DELETE ran after or before DB insert, no case rows remain
    expect([201, 404, 500]).toContain(uploadRes.status);
    const remainingFiles = await fs.readdir(uploadsDir);
    if (uploadRes.status !== 201) {
      expect(remainingFiles).toHaveLength(0);
    }
  });

  it('L-01: cancelCase removes pending Case A jobs, preserves Case B jobs, and does not falsely claim active in-flight abort', async () => {
    const uploadsDir = await makeTempDir('vericase-step75-cancel-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      INGESTION_CONCURRENCY: '1',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createHardeningInMemoryPool();
    const baseEmbedder = new MockEmbeddingProvider(64);

    let releaseInFlight!: () => void;
    const inFlightGate = new Promise<void>((resolve) => {
      releaseInFlight = resolve;
    });
    let inFlightStartedResolve!: () => void;
    const inFlightStarted = new Promise<void>((resolve) => {
      inFlightStartedResolve = resolve;
    });

    const embeddedTexts: string[] = [];
    const blockingEmbedder = {
      modelId: baseEmbedder.modelId,
      dimensions: baseEmbedder.dimensions,
      embedQuery: (t: string) => baseEmbedder.embedQuery(t),
      embedDocuments: async (texts: string[]) => {
        embeddedTexts.push(...texts);
        if (texts.some((t) => t.includes('INFLIGHT_JOB_A1'))) {
          inFlightStartedResolve();
          await inFlightGate;
        }
        return baseEmbedder.embedDocuments(texts);
      },
    };

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: blockingEmbedder,
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseA = (await request(app).post('/cases').send({ title: 'Queue Case A' })).body.case_id as string;
    const caseB = (await request(app).post('/cases').send({ title: 'Queue Case B' })).body.case_id as string;

    // Upload Job 1 (Case A) -> starts immediately and blocks in-flight (concurrency=1)
    await request(app)
      .post(`/cases/${caseA}/documents`)
      .attach('files', Buffer.from('INFLIGHT_JOB_A1 evidence', 'utf8'), {
        filename: 'a1.txt',
        contentType: 'text/plain',
      });
    await inFlightStarted;

    // Enqueue Job 2 (Case A, pending) and Job 3 (Case B, pending)
    await request(app)
      .post(`/cases/${caseA}/documents`)
      .attach('files', Buffer.from('PENDING_JOB_A2 evidence', 'utf8'), {
        filename: 'a2.txt',
        contentType: 'text/plain',
      });
    await request(app)
      .post(`/cases/${caseB}/documents`)
      .attach('files', Buffer.from('PENDING_JOB_B1 evidence', 'utf8'), {
        filename: 'b1.txt',
        contentType: 'text/plain',
      });

    expect(queue.getStats()).toEqual({ pending: 2, inFlight: 1 });

    // Cancel pending jobs for Case A: removes ONLY PENDING_JOB_A2, keeps PENDING_JOB_B1
    const cancelled = queue.cancelCase(caseA);
    expect(cancelled).toBe(1);
    expect(queue.getStats()).toEqual({ pending: 1, inFlight: 1 });

    // Release in-flight Job 1 and wait for queue to drain
    releaseInFlight();
    await queue.waitForIdle();

    // Job 1 (already in-flight) ran to completion; Job 2 (pending Case A) NEVER ran; Job 3 (Case B) completed INDEXED
    expect(embeddedTexts.some((t) => t.includes('INFLIGHT_JOB_A1'))).toBe(true);
    expect(embeddedTexts.some((t) => t.includes('PENDING_JOB_A2'))).toBe(false);
    expect(embeddedTexts.some((t) => t.includes('PENDING_JOB_B1'))).toBe(true);

    const docB = [...db.docs.values()].find((d) => d.case_id === caseB)!;
    expect(docB.status).toBe('INDEXED');
  });

  it('L-01: single-document DELETE returns 500 ERR-12 on unlink failure while preserving 200 on normal delete and ENOENT', async () => {
    const uploadsDir = await makeTempDir('vericase-step75-docdel-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createHardeningInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseId = (await request(app).post('/cases').send({ title: 'Single Doc Delete Case' }))
      .body.case_id as string;

    const up = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', Buffer.from('Doc 1 content', 'utf8'), { filename: 'd1.txt', contentType: 'text/plain' })
      .attach('files', Buffer.from('Doc 2 content', 'utf8'), { filename: 'd2.txt', contentType: 'text/plain' })
      .attach('files', Buffer.from('Doc 3 content', 'utf8'), { filename: 'd3.txt', contentType: 'text/plain' });
    await queue.waitForIdle();

    const doc1Id = up.body.results[0].document_id as string;
    const doc2Id = up.body.results[1].document_id as string;
    const doc3Id = up.body.results[2].document_id as string;
    const doc1Path = path.join(uploadsDir, db.docs.get(doc1Id)!.stored_name);
    const doc2Path = path.join(uploadsDir, db.docs.get(doc2Id)!.stored_name);

    // 1. Normal delete -> 200 and file removed from disk
    const res1 = await request(app).delete(`/cases/${caseId}/documents/${doc1Id}`);
    expect(res1.status).toBe(200);
    expect(res1.body).toEqual({ deleted: true, document_id: doc1Id });
    await expect(fs.access(doc1Path)).rejects.toThrow();

    // 2. Missing disk file (ENOENT) -> 200
    await fs.unlink(doc2Path);
    const res2 = await request(app).delete(`/cases/${caseId}/documents/${doc2Id}`);
    expect(res2.status).toBe(200);
    expect(res2.body).toEqual({ deleted: true, document_id: doc2Id });

    // 3. Unlink failure (EACCES) -> 500 ERR-12 with database_deleted: true
    const unlinkSpy = vi.spyOn(fs, 'unlink').mockRejectedValueOnce(
      Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
    );
    const res3 = await request(app).delete(`/cases/${caseId}/documents/${doc3Id}`);
    unlinkSpy.mockRestore();

    expect(res3.status).toBe(500);
    expect(res3.body.error_id).toBe('ERR-12');
    expect(res3.body.document_id).toBe(doc3Id);
    expect(res3.body.database_deleted).toBe(true);
    expect(db.docs.has(doc3Id)).toBe(false);
  });
});
