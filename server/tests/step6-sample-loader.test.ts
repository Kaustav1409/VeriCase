import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { SAMPLE_CASE_TITLE, SAMPLE_FILENAMES } from '../src/cases/sample-loader.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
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
}

function createSampleLoaderInMemoryPool() {
  const cases = new Map<string, StoredCase>();
  const docs = new Map<string, StoredDoc>();
  const segs = new Map<string, StoredSeg>();

  // Real async advisory-lock queue per lock key to test cross-instance serialization
  const lockQueues = new Map<string, Array<() => void>>();
  const activeLocks = new Set<string>();

  async function acquireAdvisoryLock(key: string): Promise<void> {
    if (!activeLocks.has(key)) {
      activeLocks.add(key);
      return;
    }
    await new Promise<void>((resolve) => {
      const q = lockQueues.get(key) ?? [];
      q.push(resolve);
      lockQueues.set(key, q);
    });
  }

  function releaseAdvisoryLocks(held: Set<string>): void {
    for (const key of held) {
      const q = lockQueues.get(key);
      if (q && q.length > 0) {
        const next = q.shift()!;
        next();
      } else {
        activeLocks.delete(key);
      }
    }
    held.clear();
  }

  interface TxState {
    inTx: boolean;
    heldLocks: Set<string>;
    casesSnapshot: Map<string, StoredCase> | null;
    docsSnapshot: Map<string, StoredDoc> | null;
    segsSnapshot: Map<string, StoredSeg> | null;
  }

  async function executeWithState<T extends QueryResultRow = QueryResultRow>(
    state: TxState | null,
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN') {
      if (state) {
        state.inTx = true;
        state.casesSnapshot = new Map([...cases.entries()].map(([k, v]) => [k, { ...v }]));
        state.docsSnapshot = new Map([...docs.entries()].map(([k, v]) => [k, { ...v }]));
        state.segsSnapshot = new Map([...segs.entries()].map(([k, v]) => [k, { ...v }]));
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql === 'COMMIT') {
      if (state) {
        state.inTx = false;
        state.casesSnapshot = null;
        state.docsSnapshot = null;
        state.segsSnapshot = null;
        releaseAdvisoryLocks(state.heldLocks);
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql === 'ROLLBACK') {
      if (state) {
        if (state.casesSnapshot) {
          cases.clear();
          for (const [k, v] of state.casesSnapshot) cases.set(k, v);
        }
        if (state.docsSnapshot) {
          docs.clear();
          for (const [k, v] of state.docsSnapshot) docs.set(k, v);
        }
        if (state.segsSnapshot) {
          segs.clear();
          for (const [k, v] of state.segsSnapshot) segs.set(k, v);
        }
        state.inTx = false;
        state.casesSnapshot = null;
        state.docsSnapshot = null;
        state.segsSnapshot = null;
        releaseAdvisoryLocks(state.heldLocks);
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) {
      const key = String(params[0] ?? '');
      if (state && !state.heldLocks.has(key)) {
        await acquireAdvisoryLock(key);
        state.heldLocks.add(key);
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id, owner_user_id, title, description, created_at, updated_at FROM cases WHERE owner_user_id = $1 AND title = $2')) {
      const target = String(params[1]);
      const matched = [...cases.values()]
        .filter((c) => c.title === target)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      const rows = matched.length > 0 ? [matched[0]] : [];
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id FROM cases WHERE case_id = $1')) {
      const c = cases.get(String(params[0]));
      return { rows: (c ? [{ case_id: c.case_id }] : []) as unknown as T[], rowCount: c ? 1 : 0 } as QueryResult<T>;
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
    if (
      sql.startsWith(
        "UPDATE documents SET status = 'QUEUED', error_message = NULL WHERE case_id = $1 AND document_id = $2 AND status = 'FAILED'",
      )
    ) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0]) || d.status !== 'FAILED') {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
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
    if (sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2 RETURNING stored_name')) {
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
      };
      segs.set(seg.segment_id, seg);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in Step 6.2 test double: ${sql}`);
  }

  const pool = {
    query: <T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) =>
      executeWithState<T>(null, text, params),
    connect: async () => {
      const state: TxState = {
        inTx: false,
        heldLocks: new Set(),
        casesSnapshot: null,
        docsSnapshot: null,
        segsSnapshot: null,
      };
      return {
        query: <T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) =>
          executeWithState<T>(state, text, params),
        release: () => {
          releaseAdvisoryLocks(state.heldLocks);
        },
      } as unknown as PoolClient;
    },
  } as unknown as Pool;
  return { pool, cases, docs, segs };
}

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function copyRealSampleFiles(targetDir: string): Promise<void> {
  const srcDir = path.resolve(process.cwd(), '..', 'sample-data', 'case-042');
  for (const filename of SAMPLE_FILENAMES) {
    await fs.copyFile(path.join(srcDir, filename), path.join(targetDir, filename));
  }
}

afterAll(async () => {
  for (const dir of tempDirs) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('Step 6.2 — POST /cases/load-sample (Idempotent Case 042 Loader)', () => {
  it('first load creates Case 042 (201), queues all 6 files through real ingestion, and second load returns 200 READY without duplicates', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-uploads-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    // 1. First load -> 201 Created, all 6 queued
    const first = await request(app).post('/cases/load-sample');
    expect(first.status).toBe(201);
    expect(first.body.status).toBe('QUEUED');
    expect(first.body.already_loaded).toBe(false);
    expect(first.body.case.title).toBe(SAMPLE_CASE_TITLE);
    expect(first.body.results).toHaveLength(6);
    expect(first.body.results.every((r: { status: string }) => r.status === 'QUEUED')).toBe(true);
    expect(db.cases.size).toBe(1);
    expect(db.docs.size).toBe(6);

    // Wait for real production queue to finish extraction, chunking, embedding, indexing
    await queue.waitForIdle();

    const docsAfterIndex = [...db.docs.values()];
    expect(docsAfterIndex).toHaveLength(6);
    expect(docsAfterIndex.every((d) => d.status === 'INDEXED')).toBe(true);
    const pdfDoc = docsAfterIndex.find((d) => d.filename === 'incident_report.pdf');
    expect(pdfDoc?.page_count).toBe(3);
    expect((pdfDoc?.segment_count ?? 0) > 0).toBe(true);
    expect(db.segs.size).toBeGreaterThanOrEqual(6);

    // 2. Second load -> 200 OK, READY, already_loaded: true, zero duplicates
    const second = await request(app).post('/cases/load-sample');
    expect(second.status).toBe(200);
    expect(second.body.status).toBe('READY');
    expect(second.body.already_loaded).toBe(true);
    expect(second.body.case.case_id).toBe(first.body.case.case_id);
    expect(second.body.documents).toHaveLength(6);
    expect(db.cases.size).toBe(1);
    expect(db.docs.size).toBe(6);
  });

  it('concurrent POST /cases/load-sample requests do not create duplicate sample cases or documents', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-concurrent-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const responses = await Promise.all([
      request(app).post('/cases/load-sample'),
      request(app).post('/cases/load-sample'),
      request(app).post('/cases/load-sample'),
    ]);

    await queue.waitForIdle();

    const caseIds = new Set(responses.map((r) => r.body.case.case_id));
    expect(caseIds.size).toBe(1);
    expect(db.cases.size).toBe(1);
    expect(db.docs.size).toBe(6);
    expect([...db.docs.values()].every((d) => d.status === 'INDEXED')).toBe(true);
  });

  it('returns 500 ERR-SAMPLE-MISSING and creates zero cases when sample files are missing', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-missing-uploads-');
    const emptySampleDir = await makeTempDir('vericase-step6-missing-data-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
      SAMPLE_DATA_DIR: emptySampleDir,
    });
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    const res = await request(app).post('/cases/load-sample');
    expect(res.status).toBe(500);
    expect(res.body.error_id).toBe('ERR-SAMPLE-MISSING');
    expect(db.cases.size).toBe(0);
    expect(db.docs.size).toBe(0);
  });

  it('handles validation failures: rolls back newly created case when all files fail validation, and reports PARTIAL when one fails', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-val-uploads-');
    const badAllDir = await makeTempDir('vericase-step6-val-allbad-');
    // Put PNG magic bytes in all 6 files so magic-byte validation rejects all of them with ERR-01
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    for (const filename of SAMPLE_FILENAMES) {
      await fs.writeFile(path.join(badAllDir, filename), pngBytes);
    }

    const cfgAllBad = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
      SAMPLE_DATA_DIR: badAllDir,
    });
    const dbAllBad = createSampleLoaderInMemoryPool();
    const appAllBad = createApp({
      pool: dbAllBad.pool,
      cfg: cfgAllBad,
      embedder: new MockEmbeddingProvider(cfgAllBad.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    const resAllBad = await request(appAllBad).post('/cases/load-sample');
    expect(resAllBad.status).toBe(400);
    expect(resAllBad.body.error_id).toBe('ERR-01');
    expect(resAllBad.body.results).toHaveLength(6);
    expect(dbAllBad.cases.size).toBe(0); // Rolled back empty case
    expect(dbAllBad.docs.size).toBe(0);

    // Now test 5 valid files + 1 invalid file -> PARTIAL, never READY
    const partialDir = await makeTempDir('vericase-step6-val-partial-');
    await copyRealSampleFiles(partialDir);
    await fs.writeFile(path.join(partialDir, 'team_chat.txt'), pngBytes);

    const cfgPartial = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
      SAMPLE_DATA_DIR: partialDir,
    });
    const dbPartial = createSampleLoaderInMemoryPool();
    const appPartial = createApp({
      pool: dbPartial.pool,
      cfg: cfgPartial,
      embedder: new MockEmbeddingProvider(cfgPartial.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queuePartial = appPartial.locals.ingestionQueue as IngestionQueue;

    const resPartial = await request(appPartial).post('/cases/load-sample');
    expect(resPartial.status).toBe(201);
    expect(resPartial.body.status).toBe('PARTIAL');
    expect(resPartial.body.already_loaded).toBe(false);
    const rejected = resPartial.body.results.find(
      (r: { filename: string }) => r.filename === 'team_chat.txt',
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.error_id).toBe('ERR-01');
    expect(dbPartial.docs.size).toBe(5);

    await queuePartial.waitForIdle();
  });

  it('enforces case storage quota and rolls back newly created case when quota rejects all files', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-quota-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    // Force a tiny quota (100 bytes) to trigger ERR-02 on every sample file
    const tinyQuotaCfg = { ...cfg, maxCaseSizeMb: 100 / (1024 * 1024) };
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg: tinyQuotaCfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    const res = await request(app).post('/cases/load-sample');
    expect(res.status).toBe(400);
    expect(res.body.error_id).toBe('ERR-02');
    expect(res.body.results).toHaveLength(6);
    expect(res.body.results.every((r: { error_id: string }) => r.error_id === 'ERR-02')).toBe(true);
    expect(db.cases.size).toBe(0);
  });

  it('does not claim READY for a FAILED or EXTRACTING sample case, and recovers FAILED documents via retry', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-recover-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    // Initial load & wait for indexing
    const first = await request(app).post('/cases/load-sample');
    expect(first.status).toBe(201);
    await queue.waitForIdle();

    // Simulate one document in EXTRACTING (still in progress) -> must report PROCESSING, not READY
    const chatDoc = [...db.docs.values()].find((d) => d.filename === 'team_chat.txt')!;
    chatDoc.status = 'EXTRACTING';

    const whileExtracting = await request(app).post('/cases/load-sample');
    expect(whileExtracting.status).toBe(200);
    expect(whileExtracting.body.status).toBe('PROCESSING');
    expect(whileExtracting.body.already_loaded).toBe(false);
    expect(db.docs.size).toBe(6);

    // Simulate one document in FAILED state (disk file still present) -> must retry it and not claim READY
    chatDoc.status = 'FAILED';
    chatDoc.error_message = 'Simulated transient provider error';

    const recoverRes = await request(app).post('/cases/load-sample');
    expect(recoverRes.status).toBe(200);
    expect(recoverRes.body.status).toBe('PROCESSING');
    expect(recoverRes.body.already_loaded).toBe(false);
    expect(recoverRes.body.retried_document_ids).toEqual([chatDoc.document_id]);
    expect(db.docs.size).toBe(6);

    await queue.waitForIdle();
    expect(db.docs.get(chatDoc.document_id)?.status).toBe('INDEXED');

    // Now that all 6 are INDEXED again, next call returns 200 READY
    const readyRes = await request(app).post('/cases/load-sample');
    expect(readyRes.status).toBe(200);
    expect(readyRes.body.status).toBe('READY');
    expect(readyRes.body.already_loaded).toBe(true);
  });

  it('multi-instance concurrency: two independent Express instances sharing a DB do not create duplicate cases or documents', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-multi-instance-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    const sharedDb = createSampleLoaderInMemoryPool();

    // Two completely separate app instances (separate SampleCaseLoader & IngestionQueue instances)
    const appA = createApp({
      pool: sharedDb.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const appB = createApp({
      pool: sharedDb.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    const [resA, resB] = await Promise.all([
      request(appA).post('/cases/load-sample'),
      request(appB).post('/cases/load-sample'),
    ]);

    await (appA.locals.ingestionQueue as IngestionQueue).waitForIdle();
    await (appB.locals.ingestionQueue as IngestionQueue).waitForIdle();

    expect(resA.body.case.case_id).toBe(resB.body.case.case_id);
    expect(new Set([resA.status, resB.status])).toEqual(new Set([201, 200]));
    expect(sharedDb.cases.size).toBe(1);
    expect(sharedDb.docs.size).toBe(6);
    expect([...sharedDb.docs.values()].every((d) => d.status === 'INDEXED')).toBe(true);
  });

  it('content integrity: preserves user-uploaded file sharing a sample filename, never retries it, and refuses to claim READY', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-content-integrity-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    // Pre-create Case 042 and manually upload a user file named team_chat.txt with different content
    const createdCase = await request(app)
      .post('/cases')
      .send({ title: SAMPLE_CASE_TITLE, description: 'User-created case' });
    expect(createdCase.status).toBe(201);
    const caseId = createdCase.body.case_id as string;

    const userContent = 'User personal investigation notes — NOT the Case 042 team chat.';
    const uploadRes = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', Buffer.from(userContent, 'utf8'), {
        filename: 'team_chat.txt',
        contentType: 'text/plain',
      });
    expect(uploadRes.status).toBe(201);
    await queue.waitForIdle();

    const userDocId = uploadRes.body.results[0].document_id as string;
    const userDocBefore = { ...db.docs.get(userDocId)! };
    expect(userDocBefore.status).toBe('INDEXED');

    // Call load-sample: should load the other 5 files, preserve user's team_chat.txt, and report PARTIAL (ERR-SAMPLE-CONFLICT)
    const loadRes = await request(app).post('/cases/load-sample');
    expect(loadRes.status).toBe(200);
    expect(loadRes.body.status).toBe('PARTIAL');
    expect(loadRes.body.already_loaded).toBe(false);
    const conflictItem = loadRes.body.results.find(
      (r: { filename: string }) => r.filename === 'team_chat.txt',
    );
    expect(conflictItem.status).toBe('REJECTED');
    expect(conflictItem.error_id).toBe('ERR-SAMPLE-CONFLICT');

    await queue.waitForIdle();

    // User's document metadata and stored bytes remain completely untouched
    const userDocAfter = db.docs.get(userDocId)!;
    expect(userDocAfter.stored_name).toBe(userDocBefore.stored_name);
    const storedBytes = await fs.readFile(path.join(uploadsDir, userDocAfter.stored_name), 'utf8');
    expect(storedBytes).toBe(userContent);

    // Even if user's mismatched file is FAILED, load-sample must NOT retry it or claim READY
    userDocAfter.status = 'FAILED';
    userDocAfter.error_message = 'User file failure';
    const retryAttempt = await request(app).post('/cases/load-sample');
    expect(retryAttempt.status).toBe(200);
    expect(retryAttempt.body.status).toBe('PARTIAL');
    expect(retryAttempt.body.already_loaded).toBe(false);
    expect(retryAttempt.body.retried_document_ids).toEqual([]);
    expect(db.docs.get(userDocId)?.status).toBe('FAILED');
  });

  it('recovery safety: marks document FAILED instead of leaving it stuck in QUEUED if queue.enqueue fails after commit', async () => {
    const uploadsDir = await makeTempDir('vericase-step6-enqueue-fail-');
    const cfg = loadConfig({
      NODE_ENV: 'test',
      AI_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: uploadsDir,
    });
    const db = createSampleLoaderInMemoryPool();
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const origEnqueue = queue.enqueue.bind(queue);
    const enqueueSpy = vi.spyOn(queue, 'enqueue').mockImplementation((job) => {
      if (job.filename === 'badge_access.log') {
        throw new Error('Simulated queue failure');
      }
      return origEnqueue(job);
    });

    const res = await request(app).post('/cases/load-sample');
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PARTIAL');
    expect(res.body.already_loaded).toBe(false);

    const badgeResult = res.body.results.find(
      (r: { filename: string }) => r.filename === 'badge_access.log',
    );
    expect(badgeResult.status).toBe('FAILED');
    expect(badgeResult.error_id).toBe('ERR-05');

    await queue.waitForIdle();
    enqueueSpy.mockRestore();

    const badgeDoc = [...db.docs.values()].find((d) => d.filename === 'badge_access.log')!;
    expect(badgeDoc.status).toBe('FAILED');
    expect(badgeDoc.error_message).toContain('Failed to enqueue');
  });
});
