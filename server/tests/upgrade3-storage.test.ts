import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { runMigrations } from '../src/db/migrate.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import type { EmbeddingProvider } from '../src/embedding-adapter/types.js';
import { extractDocumentFromBuffer, ExtractionError } from '../src/ingestion/extractors.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import {
  buildCaseStorageKey,
  computeSha256Hex,
  createEvidenceStorage,
  isStorageKeyOwnedByCase,
  isValidStorageKey,
  LocalEvidenceStorage,
  type EvidenceStorage,
} from '../src/storage/index.js';
import { buildTestPdf } from './pdf-fixture.js';
import { TEST_AUTH_USER } from './test-auth.js';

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
}

function createStorageTestPool() {
  const cases = new Map<
    string,
    { case_id: string; title: string; description: string; created_at: string; updated_at: string }
  >();
  const docs = new Map<string, StoredDoc>();
  const segs = new Map<string, StoredSeg>();

  async function execute<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SELECT pg_advisory_xact_lock')) {
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id, owner_user_id, title, description, created_at, updated_at FROM cases WHERE owner_user_id = $1 AND title = $2')) {
      const target = String(params[1]);
      const found = [...cases.values()].find((c) => c.title === target);
      return { rows: (found ? [found] : []) as unknown as T[], rowCount: found ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id FROM cases WHERE case_id = $1')) {
      const c = cases.get(String(params[0]));
      return { rows: (c ? [{ case_id: c.case_id }] : []) as unknown as T[], rowCount: c ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO cases')) {
      const now = new Date().toISOString();
      const row = {
        case_id: String(params[0]),
        title: String(params[1]),
        description: String(params[2]),
        created_at: now,
        updated_at: now,
      };
      cases.set(row.case_id, row);
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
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
    if (sql.startsWith('SELECT stored_name FROM documents WHERE case_id = $1')) {
      const rows = [...docs.values()]
        .filter((d) => d.case_id === String(params[0]))
        .map((d) => ({ stored_name: d.stored_name }));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM cases WHERE case_id = $1')) {
      const id = String(params[0]);
      const existed = cases.delete(id);
      for (const [docId, d] of docs) {
        if (d.case_id === id) docs.delete(docId);
      }
      for (const [segId, s] of segs) {
        if (s.case_id === id) segs.delete(segId);
      }
      return { rows: [], rowCount: existed ? 1 : 0 } as unknown as QueryResult<T>;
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
    if (sql.startsWith("SELECT * FROM documents WHERE status = 'QUEUED'")) {
      const rows = [...docs.values()].filter((d) => d.status === 'QUEUED');
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith("UPDATE documents SET status = 'FAILED', error_message = 'Processing interrupted")) {
      let count = 0;
      for (const d of docs.values()) {
        if (d.status === 'EXTRACTING' || d.status === 'INDEXING') {
          d.status = 'FAILED';
          d.error_message = 'Processing interrupted by server restart. Please retry.';
          count += 1;
        }
      }
      return { rows: [], rowCount: count } as unknown as QueryResult<T>;
    }
    if (sql.startsWith("UPDATE documents SET status = 'QUEUED', error_message = NULL WHERE case_id = $1 AND document_id = $2 AND status = 'FAILED'")) {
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
      }
      return { rows: [], rowCount: d ? 1 : 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM segments WHERE case_id = $1 AND document_id = $2')) {
      for (const [id, s] of segs) {
        if (s.case_id === String(params[0]) && s.document_id === String(params[1])) {
          segs.delete(id);
        }
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO segments')) {
      const s: StoredSeg = {
        segment_id: String(params[0]),
        case_id: String(params[1]),
        document_id: String(params[2]),
        chunk_index: Number(params[3]),
        content: String(params[4]),
      };
      segs.set(s.segment_id, s);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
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
      for (const [id, s] of segs) {
        if (s.document_id === d.document_id) segs.delete(id);
      }
      return { rows: [{ stored_name: d.stored_name } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2')) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      docs.delete(d.document_id);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in upgrade3-storage.test.ts: ${sql}`);
  }

  const client = { query: execute, release: () => undefined } as unknown as PoolClient;
  const pool = {
    query: execute,
    connect: async () => client,
  } as unknown as Pool;

  return { pool, cases, docs, segs };
}

describe('Upgrade 3 Phase 2 — Storage Keys, LocalEvidenceStorage & Buffer Extraction', () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    for (const dir of tempDirs) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTempDir(prefix: string): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('validates case-prefixed and legacy flat keys while strictly rejecting traversal and cross-case access', () => {
    const caseA = crypto.randomUUID();
    const caseB = crypto.randomUUID();
    const keyA = buildCaseStorageKey(caseA, '.pdf');

    expect(keyA.startsWith(`cases/${caseA}/`)).toBe(true);
    expect(keyA.endsWith('.pdf')).toBe(true);
    expect(isValidStorageKey(keyA)).toBe(true);
    expect(isStorageKeyOwnedByCase(keyA, caseA)).toBe(true);
    expect(isStorageKeyOwnedByCase(keyA, caseB)).toBe(false);

    // Backward-compatible legacy flat key
    const legacyKey = `${crypto.randomUUID()}.txt`;
    expect(isValidStorageKey(legacyKey)).toBe(true);
    expect(isStorageKeyOwnedByCase(legacyKey, caseA)).toBe(true);

    // Unsafe keys rejected
    const unsafeKeys = [
      '',
      '../outside.txt',
      `cases/${caseA}/../../outside.txt`,
      `cases/${caseA}\\evil.txt`,
      `/cases/${caseA}/file.txt`,
      `cases/not-a-uuid/file.txt`,
      `cases/${caseA}/sub/file.txt`,
      `cases/${caseA}/file.txt\0.pdf`,
      'C:\\Windows\\win.ini',
      '.',
      '..',
    ];
    for (const bad of unsafeKeys) {
      expect(isValidStorageKey(bad)).toBe(false);
      expect(isStorageKeyOwnedByCase(bad, caseA)).toBe(false);
    }
  });

  it('supports put/get/exists/delete for case-prefixed and legacy keys and cleans empty parent directories', async () => {
    const dir = await makeTempDir('vericase-u3-local-');
    const storage = new LocalEvidenceStorage(dir);
    const caseId = crypto.randomUUID();
    const key = buildCaseStorageKey(caseId, '.txt');
    const payload = Buffer.from('Forensic badge log entry 21:12:04 East Lab', 'utf8');

    await storage.putObject(key, payload, 'text/plain');
    expect(await storage.exists(key)).toBe(true);
    expect((await storage.getObject(key))?.equals(payload)).toBe(true);

    const delRes = await storage.deleteObject(key);
    expect(delRes).toEqual({ ok: true });
    expect(await storage.exists(key)).toBe(false);
    expect(await storage.getObject(key)).toBeNull();
    // Empty cases/<caseId> and cases/ directories cleaned up
    expect(await fs.readdir(dir)).toEqual([]);

    // Legacy flat file still readable and deletable
    const legacyKey = `${crypto.randomUUID()}.log`;
    await fs.writeFile(path.join(dir, legacyKey), payload);
    expect(await storage.exists(legacyKey)).toBe(true);
    expect((await storage.getObject(legacyKey))?.equals(payload)).toBe(true);
    expect(await storage.deleteObject(legacyKey)).toEqual({ ok: true });

    // Unsafe traversal key rejected without touching filesystem
    expect(await storage.deleteObject('../outside.txt')).toEqual({ ok: false, reason: 'unsafe_key' });
    await expect(storage.putObject('../outside.txt', payload, 'text/plain')).rejects.toThrow();
  });

  it('extracts PDF, Markdown, and plain text directly from Buffers and enforces ERR-03/ERR-04', async () => {
    const pdfBuf = buildTestPdf([
      'Page 1: East Lab incident report summary.',
      'Page 2: Badge #4418 entered at 21:12:04.',
    ]);
    const pdfRes = await extractDocumentFromBuffer(pdfBuf, 'incident.pdf');
    expect(pdfRes.kind).toBe('pdf');
    if (pdfRes.kind === 'pdf') {
      expect(pdfRes.pageCount).toBe(2);
      expect(pdfRes.pages[1].text).toContain('21:12:04');
    }

    const mdRes = await extractDocumentFromBuffer(
      Buffer.from('# Witness Statement\nElena saw Marcus leave the East Lab.', 'utf8'),
      'witness.md',
    );
    expect(mdRes.kind).toBe('markdown');

    await expect(
      extractDocumentFromBuffer(Buffer.from('short', 'utf8'), 'tiny.txt'),
    ).rejects.toMatchObject({ errorId: 'ERR-04' });

    await expect(
      extractDocumentFromBuffer(Buffer.from('%PDF-corrupt-bytes', 'utf8'), 'bad.pdf'),
    ).rejects.toBeInstanceOf(ExtractionError);
  });

  it('persists SHA-256 checksums, recovers legacy + case-prefixed QUEUED docs, verifies integrity on retry, and enforces ERR-12', async () => {
    const uploadsDir = await makeTempDir('vericase-u3-e2e-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createStorageTestPool();
    const baseEmbedder = new MockEmbeddingProvider(cfg.embeddingDim);
    let failEmbed = true;
    const flakyEmbedder: EmbeddingProvider = {
      modelId: baseEmbedder.modelId,
      dimensions: baseEmbedder.dimensions,
      embedQuery: (t) => baseEmbedder.embedQuery(t),
      embedDocuments: async (texts) => {
        if (failEmbed) throw new Error('simulated transient embedding outage');
        return baseEmbedder.embedDocuments(texts);
      },
    };

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: flakyEmbedder,
      llm: new MockLlmProvider(),
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseRes = await request(app).post('/cases').send({ title: 'Upgrade 3 Storage Case' });
    expect(caseRes.status).toBe(201);
    const caseId = caseRes.body.case_id as string;

    const evidenceBytes = Buffer.from(
      '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door\n2026-10-14 21:47:11 EXIT Badge #4418 East Lab Door\n',
      'utf8',
    );
    const expectedSha = computeSha256Hex(evidenceBytes);

    // 1. Upload persists case-prefixed key + SHA-256 + storage_provider='local'; initial embed fails -> FAILED
    const uploadRes = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', evidenceBytes, 'badge_access.log');
    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.results[0].document_id as string;
    await queue.waitForIdle();

    const storedDoc = db.docs.get(docId)!;
    expect(storedDoc.stored_name.startsWith(`cases/${caseId}/`)).toBe(true);
    expect(storedDoc.content_sha256).toBe(expectedSha);
    expect(storedDoc.storage_provider).toBe('local');
    expect(storedDoc.status).toBe('FAILED');

    // 2. Tampered file on disk fails SHA-256 integrity check on retry (422 ERR-03)
    const fullDiskPath = path.join(uploadsDir, storedDoc.stored_name);
    await fs.writeFile(fullDiskPath, Buffer.from('TAMPERED CONTENT BEYOND RECOGNITION', 'utf8'));
    const tamperedRetry = await request(app).post(`/cases/${caseId}/documents/${docId}/retry`);
    expect(tamperedRetry.status).toBe(422);
    expect(tamperedRetry.body.error_id).toBe('ERR-03');

    // 3. Restore authentic bytes -> retry succeeds and indexes without duplicate segments
    await fs.writeFile(fullDiskPath, evidenceBytes);
    failEmbed = false;
    const retryRes = await request(app).post(`/cases/${caseId}/documents/${docId}/retry`);
    expect(retryRes.status).toBe(202);
    await queue.waitForIdle();

    expect(db.docs.get(docId)!.status).toBe('INDEXED');
    const segCountAfterFirstIndex = [...db.segs.values()].filter((s) => s.document_id === docId).length;
    expect(segCountAfterFirstIndex).toBeGreaterThan(0);

    // 4. Legacy flat QUEUED document recovers cleanly on startup without modifying legacy stored_name
    const legacyDocId = crypto.randomUUID();
    const legacyFlatName = `${crypto.randomUUID()}.txt`;
    await fs.writeFile(
      path.join(uploadsDir, legacyFlatName),
      'Legacy evidence note confirming East Lab east corridor sensor calibration.',
      'utf8',
    );
    db.docs.set(legacyDocId, {
      document_id: legacyDocId,
      case_id: caseId,
      filename: 'legacy_note.txt',
      stored_name: legacyFlatName,
      mime_type: 'text/plain',
      size_bytes: 73,
      content_sha256: null,
      storage_provider: 'local',
      status: 'QUEUED',
      error_message: null,
      page_count: null,
      segment_count: 0,
      uploaded_at: new Date().toISOString(),
      indexed_at: null,
    });

    const recovery = await queue.recoverInterruptedJobs();
    expect(recovery.reenqueuedCount).toBe(1);
    await queue.waitForIdle();
    expect(db.docs.get(legacyDocId)!.status).toBe('INDEXED');

    // 5. Failed storage putObject rolls back DB row so no orphaned QUEUED row remains
    const failingPutStorage: EvidenceStorage = {
      providerName: 'local',
      putObject: vi.fn(async () => {
        throw new Error('disk full');
      }),
      getObject: vi.fn(async () => null),
      exists: vi.fn(async () => false),
      deleteObject: vi.fn(async () => ({ ok: false as const, reason: 'delete_failed' as const })),
    };
    const appFailStore = createApp({
      pool: db.pool,
      cfg,
      embedder: baseEmbedder,
      llm: new MockLlmProvider(),
      storage: failingPutStorage,
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });

    const docsBeforeFail = db.docs.size;
    const failUpload = await request(appFailStore)
      .post(`/cases/${caseId}/documents`)
      .attach('files', Buffer.from('Valid upload text that fails storage write.', 'utf8'), 'fail.txt');
    expect(failUpload.status).toBe(201);
    expect(failUpload.body.results[0]).toMatchObject({ status: 'REJECTED', error_id: 'ERR-05' });
    expect(db.docs.size).toBe(docsBeforeFail);

    // 6. Real storage delete failure surfaces 500 ERR-12 while DB row is removed
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const delFailRes = await request(appFailStore).delete(`/cases/${caseId}/documents/${legacyDocId}`);
    expect(delFailRes.status).toBe(500);
    expect(delFailRes.body).toMatchObject({
      error_id: 'ERR-12',
      document_id: legacyDocId,
      database_deleted: true,
    });
    expect(db.docs.has(legacyDocId)).toBe(false);
    errSpy.mockRestore();
  });

  it('M-01: detects checksum mismatch during startup recovery before extraction without modifying existing segments', async () => {
    const uploadsDir = await makeTempDir('vericase-u3-m01-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createStorageTestPool();
    const storage = new LocalEvidenceStorage(uploadsDir);

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      storage,
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseRes = await request(app).post('/cases').send({ title: 'Startup Recovery Checksum Case' });
    const caseId = caseRes.body.case_id as string;

    const originalBytes = Buffer.from('Authentic log entry at 21:12:04 for Badge #4418.', 'utf8');
    const tamperedBytes = Buffer.from('Tampered log entry at 23:59:59 for Badge #9999.', 'utf8');
    const key = buildCaseStorageKey(caseId, '.log');
    await storage.putObject(key, tamperedBytes, 'text/plain');

    const docId = crypto.randomUUID();
    const existingSegId = crypto.randomUUID();
    db.docs.set(docId, {
      document_id: docId,
      case_id: caseId,
      filename: 'badge_access.log',
      stored_name: key,
      mime_type: 'text/plain',
      size_bytes: originalBytes.length,
      content_sha256: computeSha256Hex(originalBytes),
      storage_provider: 'local',
      status: 'QUEUED',
      error_message: null,
      page_count: null,
      segment_count: 1,
      uploaded_at: new Date().toISOString(),
      indexed_at: null,
    });
    // Pre-existing segment must NOT be deleted or replaced when checksum fails
    db.segs.set(existingSegId, {
      segment_id: existingSegId,
      case_id: caseId,
      document_id: docId,
      chunk_index: 0,
      content: 'Prior verified segment content',
    });

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const recovery = await queue.recoverInterruptedJobs();
    expect(recovery.reenqueuedCount).toBe(1);
    await queue.waitForIdle();
    errSpy.mockRestore();

    const updated = db.docs.get(docId)!;
    expect(updated.status).toBe('FAILED');
    expect(updated.error_message).toContain('integrity verification');
    expect(db.segs.has(existingSegId)).toBe(true);
    expect([...db.segs.values()].filter((s) => s.document_id === docId)).toHaveLength(1);
  });

  it('runMigrations executes schema.sql first, then sorted migration files, supports idempotency, and propagates errors', async () => {
    const tmpMigDir = await makeTempDir('vericase-u3-migs-');
    await fs.writeFile(path.join(tmpMigDir, '002_second.sql'), '-- MIGRATION_002\nSELECT 2;');
    await fs.writeFile(path.join(tmpMigDir, '001_first.sql'), '-- MIGRATION_001\nSELECT 1;');
    await fs.writeFile(path.join(tmpMigDir, 'notes.txt'), 'ignored non-sql file');

    const executed: string[] = [];
    const mockPool = {
      query: vi.fn(async (sql: string) => {
        executed.push(sql);
        return { rows: [], rowCount: 0 } as unknown as QueryResult;
      }),
    };

    // Run twice to confirm repeated idempotent execution order
    await runMigrations('postgres://unused', 768, { pool: mockPool, migrationsDir: tmpMigDir });
    expect(executed).toHaveLength(3);
    expect(executed[0]).toContain('CREATE TABLE IF NOT EXISTS documents');
    expect(executed[0]).toContain('vector(768)');
    expect(executed[1]).toContain('MIGRATION_001');
    expect(executed[2]).toContain('MIGRATION_002');

    // Verify real repository migration 001 is idempotent (ADD COLUMN IF NOT EXISTS)
    const repoExecuted: string[] = [];
    await runMigrations('postgres://unused', 768, {
      pool: {
        query: vi.fn(async (sql: string) => {
          repoExecuted.push(sql);
          return { rows: [], rowCount: 0 } as unknown as QueryResult;
        }),
      },
    });
    expect(repoExecuted.length).toBeGreaterThanOrEqual(2);
    expect(repoExecuted[1]).toContain('ADD COLUMN IF NOT EXISTS content_sha256');
    expect(repoExecuted[1]).toContain('ADD COLUMN IF NOT EXISTS storage_provider');

    // Failure in 001 propagates and stops 002 from running
    const failCalls: string[] = [];
    await expect(
      runMigrations('postgres://unused', 768, {
        migrationsDir: tmpMigDir,
        pool: {
          query: vi.fn(async (sql: string) => {
            failCalls.push(sql);
            if (sql.includes('MIGRATION_001')) {
              throw new Error('simulated_migration_failure');
            }
            return { rows: [], rowCount: 0 } as unknown as QueryResult;
          }),
        },
      }),
    ).rejects.toThrow('simulated_migration_failure');
    expect(failCalls).toHaveLength(2);
    expect(failCalls.some((s) => s.includes('MIGRATION_002'))).toBe(false);
  });

  it('SampleCaseLoader persists content_sha256 & storage_provider, rejects checksum mismatch, and supports legacy null checksums', async () => {
    const uploadsDir = await makeTempDir('vericase-u3-sample-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createStorageTestPool();
    const storage = new LocalEvidenceStorage(uploadsDir);

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      storage,
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    // 1. First load persists all 6 files with SHA-256 and storage_provider='local'
    const first = await request(app).post('/cases/load-sample');
    expect(first.status).toBe(201);
    await queue.waitForIdle();

    const loadedDocs = [...db.docs.values()];
    expect(loadedDocs).toHaveLength(6);
    for (const d of loadedDocs) {
      expect(d.status).toBe('INDEXED');
      expect(d.content_sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(d.storage_provider).toBe('local');
    }

    // 2. Second load is idempotent 200 READY
    const second = await request(app).post('/cases/load-sample');
    expect(second.status).toBe(200);
    expect(second.body.status).toBe('READY');
    expect(second.body.already_loaded).toBe(true);

    // 3. Legacy record with null content_sha256 but authentic stored bytes still passes as READY
    const targetDoc = loadedDocs[0];
    const originalSha = targetDoc.content_sha256!;
    targetDoc.content_sha256 = null;
    const legacyRes = await request(app).post('/cases/load-sample');
    expect(legacyRes.status).toBe(200);
    expect(legacyRes.body.status).toBe('READY');

    // 4. Checksum mismatch rejected honestly with ERR-SAMPLE-CONFLICT without overwriting
    targetDoc.content_sha256 = '0'.repeat(64);
    const mismatchRes = await request(app).post('/cases/load-sample');
    expect(mismatchRes.status).toBe(200);
    expect(mismatchRes.body.status).toBe('PARTIAL');
    expect(
      mismatchRes.body.results.some(
        (r: { filename: string; error_id?: string }) =>
          r.filename === targetDoc.filename && r.error_id === 'ERR-SAMPLE-CONFLICT',
      ),
    ).toBe(true);
    expect(db.docs.size).toBe(6);
    targetDoc.content_sha256 = originalSha;
  });

  it('DELETE /cases/:id with storage delete failure removes DB/retrieval records, returns sanitized ERR-12, and isolates other cases', async () => {
    const uploadsDir = await makeTempDir('vericase-u3-casedel-');
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64', UPLOADS_DIR: uploadsDir });
    const db = createStorageTestPool();
    const realStorage = new LocalEvidenceStorage(uploadsDir);

    let failKeyPrefix: string | null = null;
    const flakyStorage: EvidenceStorage = {
      providerName: 'local',
      putObject: (k, d, ct) => realStorage.putObject(k, d, ct),
      getObject: (k) => realStorage.getObject(k),
      exists: (k) => realStorage.exists(k),
      deleteObject: async (k) => {
        if (failKeyPrefix && k.startsWith(failKeyPrefix)) {
          return { ok: false, reason: 'delete_failed' };
        }
        return realStorage.deleteObject(k);
      },
    };

    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      storage: flakyStorage,
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const caseA = (await request(app).post('/cases').send({ title: 'Case A Cleanup Failure' })).body.case_id as string;
    const caseB = (await request(app).post('/cases').send({ title: 'Case B Isolated' })).body.case_id as string;

    await request(app)
      .post(`/cases/${caseA}/documents`)
      .attach('files', Buffer.from('Case A evidence entry for deletion test.', 'utf8'), 'a.txt');
    await request(app)
      .post(`/cases/${caseB}/documents`)
      .attach('files', Buffer.from('Case B evidence entry must remain intact.', 'utf8'), 'b.txt');
    await queue.waitForIdle();

    const docB = [...db.docs.values()].find((d) => d.case_id === caseB)!;
    failKeyPrefix = `cases/${caseA}/`;

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const delRes = await request(app).delete(`/cases/${caseA}`);
    errSpy.mockRestore();

    expect(delRes.status).toBe(500);
    expect(delRes.body).toEqual({
      error_id: 'ERR-12',
      message:
        'Case was removed from search, but one or more stored files could not be deleted from disk.',
      case_id: caseA,
      database_deleted: true,
      failed_cleanup_count: 1,
    });

    // Case A DB rows & segments completely purged; Case B completely untouched
    expect(db.cases.has(caseA)).toBe(false);
    expect([...db.docs.values()].filter((d) => d.case_id === caseA)).toHaveLength(0);
    expect([...db.segs.values()].filter((s) => s.case_id === caseA)).toHaveLength(0);

    expect(db.cases.has(caseB)).toBe(true);
    expect(db.docs.has(docB.document_id)).toBe(true);
    expect([...db.segs.values()].filter((s) => s.case_id === caseB).length).toBeGreaterThan(0);
    expect(await realStorage.exists(docB.stored_name)).toBe(true);
  });

  it('rejects invalid case IDs, disallowed extensions, and unsupported storage provider configs', () => {
    const validCaseId = crypto.randomUUID();
    expect(() => buildCaseStorageKey('not-a-uuid', '.pdf')).toThrow();
    expect(() => buildCaseStorageKey(validCaseId, '.exe')).toThrow();
    expect(() => buildCaseStorageKey(validCaseId, '.js')).toThrow();
    expect(() => buildCaseStorageKey(validCaseId, '')).toThrow();

    const baseCfg = loadConfig({ NODE_ENV: 'test' });
    expect(() =>
      createEvidenceStorage({ ...baseCfg, storageProvider: 'gcs' as unknown as 'local' }),
    ).toThrow(/Unsupported STORAGE_PROVIDER/);
  });
});
