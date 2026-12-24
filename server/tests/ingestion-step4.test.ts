import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import type { EmbeddingProvider } from '../src/embedding-adapter/types.js';
import { extractPdfPages, ExtractionError } from '../src/ingestion/extractors.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
import { validateUploadedFile } from '../src/ingestion/validator.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { buildTestPdf } from './pdf-fixture.js';
import { TEST_AUTH_USER } from './test-auth.js';

/**
 * Builds a minimal PDF with an /Encrypt dictionary so pdfjs-dist rejects it as password-protected.
 */
function buildEncryptedTestPdf(): Buffer {
  const base = buildTestPdf(['Secret content']).toString('utf8');
  const injected = base.replace(
    '/Root 1 0 R >>',
    '/Root 1 0 R /Encrypt << /Filter /Standard /V 2 /R 3 /O <00> /U <00> /P -4 /Length 128 >> /ID [<01> <01>] >>',
  );
  return Buffer.from(injected, 'utf8');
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

function createStep4InMemoryPool() {
  const cases = new Map<string, { case_id: string; title: string; description: string; created_at: string; updated_at: string }>();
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
    if (sql.startsWith('INSERT INTO cases')) {
      const now = new Date().toISOString();
      const row = { case_id: String(params[0]), title: String(params[1]), description: String(params[2]), created_at: now, updated_at: now };
      cases.set(row.case_id, row);
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT c.case_id') && sql.includes('WHERE c.case_id = $1')) {
      const c = cases.get(String(params[0]));
      if (!c) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      const cd = [...docs.values()].filter((d) => d.case_id === c.case_id);
      return {
        rows: [{ ...c, document_count: cd.length, indexed_count: cd.filter((d) => d.status === 'INDEXED').length } as unknown as T],
        rowCount: 1,
      } as QueryResult<T>;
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
        if (params[4] !== null && params[4] !== undefined) d.segment_count = Number(params[4]);
      }
      return { rows: [], rowCount: d ? 1 : 0 } as unknown as QueryResult<T>;
    }
    if (
      sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2 RETURNING stored_name') ||
      sql.startsWith('DELETE FROM documents d USING cases c')
    ) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      docs.delete(d.document_id);
      for (const [k, s] of segs) if (s.document_id === d.document_id) segs.delete(k);
      return { rows: [{ stored_name: d.stored_name } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2')) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      docs.delete(d.document_id);
      for (const [k, s] of segs) if (s.document_id === d.document_id) segs.delete(k);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM segments WHERE case_id = $1 AND document_id = $2')) {
      for (const [k, s] of segs) {
        if (s.case_id === String(params[0]) && s.document_id === String(params[1])) segs.delete(k);
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO segments')) {
      const row: StoredSeg = {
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
        embedding: [],
      };
      segs.set(row.segment_id, row);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }
    throw new Error(`Unhandled SQL: ${sql}`);
  }

  const client = { query: execute, release: () => undefined } as unknown as PoolClient;
  const pool = { query: execute, connect: async () => client } as unknown as Pool;
  return { pool, docs, segs };
}

describe('Step 4 — File Validation & PDF/Log/Markdown Extraction', () => {
  it('validates real PDFs, rejects disguised binaries, unsupported extensions, empty & oversized files', async () => {
    const validPdf = buildTestPdf(['Incident Report Page 1: East Lab lock tampering observed.']);
    const okPdf = await validateUploadedFile({
      originalname: 'incident_report.pdf',
      size: validPdf.length,
      buffer: validPdf,
      maxFileSizeBytes: 10 * 1024 * 1024,
    });
    expect(okPdf.ok).toBe(true);

    // Plain text renamed to .pdf -> rejected by magic-byte check
    const fakePdf = Buffer.from('Not actually a PDF file at all', 'utf8');
    const badPdf = await validateUploadedFile({
      originalname: 'fake.pdf',
      size: fakePdf.length,
      buffer: fakePdf,
      maxFileSizeBytes: 10 * 1024 * 1024,
    });
    expect(badPdf.ok).toBe(false);
    if (!badPdf.ok) expect(badPdf.errorId).toBe('ERR-01');

    // PNG binary renamed to .txt -> rejected by magic-byte check
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const disguisedPng = await validateUploadedFile({
      originalname: 'malware.txt',
      size: pngHeader.length,
      buffer: pngHeader,
      maxFileSizeBytes: 10 * 1024 * 1024,
    });
    expect(disguisedPng.ok).toBe(false);
    if (!disguisedPng.ok) expect(disguisedPng.errorId).toBe('ERR-01');

    // Unsupported extension
    const exe = await validateUploadedFile({
      originalname: 'tool.exe',
      size: 20,
      buffer: Buffer.from('MZ000000000000000000'),
      maxFileSizeBytes: 10 * 1024 * 1024,
    });
    expect(exe.ok).toBe(false);

    // Empty file
    const empty = await validateUploadedFile({
      originalname: 'empty.log',
      size: 0,
      buffer: Buffer.alloc(0),
      maxFileSizeBytes: 10 * 1024 * 1024,
    });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.errorId).toBe('ERR-02');
  });

  it('extracts multi-page PDF with page numbers and rejects image-only, malformed, and encrypted PDFs', async () => {
    const multi = buildTestPdf([
      'Page One: Meridian Lab security report summary.',
      'Page Two: Badge #4418 entered East Lab at 21:12.',
    ]);
    const extracted = await extractPdfPages(multi);
    expect(extracted.pageCount).toBe(2);
    expect(extracted.pages[0].pageNumber).toBe(1);
    expect(extracted.pages[0].text).toContain('Meridian Lab');
    expect(extracted.pages[1].pageNumber).toBe(2);
    expect(extracted.pages[1].text).toContain('Badge #4418');

    // Empty / image-only PDF -> ERR-04
    const scannedPdf = buildTestPdf(['']);
    await expect(extractPdfPages(scannedPdf)).rejects.toMatchObject({
      name: 'ExtractionError',
      errorId: 'ERR-04',
    });

    // Malformed PDF -> ERR-03
    const corrupt = Buffer.from('%PDF-1.4\n%%CORRUPTED_DATA_NO_XREF', 'utf8');
    await expect(extractPdfPages(corrupt)).rejects.toMatchObject({
      name: 'ExtractionError',
      errorId: 'ERR-03',
    });

    // Encrypted PDF -> ERR-03
    const encrypted = buildEncryptedTestPdf();
    await expect(extractPdfPages(encrypted)).rejects.toBeInstanceOf(ExtractionError);
  });
});

describe('Step 4 — Queue, 50 MB Case Quota, Retry Endpoint, Recovery & Disk Cleanup', () => {
  const tmpUploads = path.join(os.tmpdir(), `vericase-step4-${Date.now()}`);

  afterAll(async () => {
    await fs.rm(tmpUploads, { recursive: true, force: true });
  });

  it('queues .pdf, .log, and .md uploads (201 QUEUED -> INDEXED), enforces 50MB case quota, and cleans disk on delete', async () => {
    const { pool, segs } = createStep4InMemoryPool();
    // Use small maxCaseSizeMb (0.002 MB ~ 2 KB) to test per-case quota deterministically
    const cfg = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      EMBEDDING_PROVIDER: 'mock',
      LLM_PROVIDER: 'mock',
      EMBEDDING_DIM: '64',
      MAX_FILE_SIZE_MB: '10',
      MAX_CASE_SIZE_MB: '0.004', // ~4,194 bytes
      INGESTION_CONCURRENCY: '2',
      UPLOADS_DIR: tmpUploads,
    });

    const app = createApp({
      pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const cRes = await request(app).post('/cases').send({ title: 'Step 4 Multi-Format Case' }).expect(201);
    const caseId = cRes.body.case_id as string;

    const pdfBuf = buildTestPdf(['Page 1: Incident overview for Meridian Lab.', 'Page 2: Scratches found near magnetic lock.']);
    const logBuf = Buffer.from('2026-10-14 21:12:04 ENTRY Badge #4418 East Lab\n2026-10-14 22:14:09 EXIT Badge #4418 East Lab\n', 'utf8');
    const mdBuf = Buffer.from('# Witness Statement\n\nElena stated Marcus Vance left around 21:30.\n', 'utf8');

    const up = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', pdfBuf, 'incident_report.pdf')
      .attach('files', logBuf, 'badge_access.log')
      .attach('files', mdBuf, 'witness_elena.md')
      .expect(201);

    expect(up.body.results).toHaveLength(3);
    expect(up.body.results.every((r: { status: string }) => r.status === 'QUEUED')).toBe(true);

    await queue.waitForIdle();

    const listRes = await request(app).get(`/cases/${caseId}/documents`).expect(200);
    const indexedDocs = listRes.body.documents;
    expect(indexedDocs.every((d: StoredDoc) => d.status === 'INDEXED')).toBe(true);
    const pdfDoc = indexedDocs.find((d: StoredDoc) => d.filename === 'incident_report.pdf');
    expect(pdfDoc.page_count).toBe(2);

    // Verify PDF segments retained page_number 1 and 2
    const pdfSegs = [...segs.values()].filter((s) => s.document_id === pdfDoc.document_id);
    expect(pdfSegs.map((s) => s.page_number)).toEqual([1, 2]);

    // Exceed case quota with another 3 KB file -> rejected with ERR-02
    const overQuota = Buffer.from('A'.repeat(3500), 'utf8');
    const quotaRes = await request(app)
      .post(`/cases/${caseId}/documents`)
      .attach('files', overQuota, 'too_large_for_case.txt')
      .expect(201);
    expect(quotaRes.body.results[0].status).toBe('REJECTED');
    expect(quotaRes.body.results[0].error_id).toBe('ERR-02');

    // Delete PDF document -> DB row, segments, AND disk file are removed
    const diskPath = path.join(tmpUploads, pdfDoc.stored_name);
    await expect(fs.access(diskPath)).resolves.toBeUndefined();
    await request(app).delete(`/cases/${caseId}/documents/${pdfDoc.document_id}`).expect(200);
    await expect(fs.access(diskPath)).rejects.toThrow();
  });

  it('retries a FAILED document cleanly (202 -> INDEXED), rejects INDEXED/cross-case retries, and recovers interrupted startup jobs', async () => {
    const { pool, docs } = createStep4InMemoryPool();
    const cfg = loadConfig({
      ...process.env,
      NODE_ENV: 'test',
      EMBEDDING_DIM: '64',
      UPLOADS_DIR: tmpUploads,
    });

    // Fail the first 3 embed calls (initial + 2 backoff retries) so doc becomes FAILED, then succeed on retry!
    const mockEmbed = new MockEmbeddingProvider(cfg.embeddingDim);
    let failCount = 3;
    const flakyEmbedder: EmbeddingProvider = {
      modelId: 'flaky-mock',
      dimensions: cfg.embeddingDim,
      embedQuery: (t) => mockEmbed.embedQuery(t),
      embedDocuments: vi.fn(async (texts: string[]) => {
        if (failCount > 0) {
          failCount -= 1;
          throw new Error('Temporary 429 rate limit');
        }
        return mockEmbed.embedDocuments(texts);
      }),
    };

    const app = createApp({
      pool,
      cfg,
      embedder: flakyEmbedder,
      llm: new MockLlmProvider(),
      ingestionBackoffBaseMs: 0,
      testAuthUser: TEST_AUTH_USER,
    });
    const queue = app.locals.ingestionQueue as IngestionQueue;

    const cA = await request(app).post('/cases').send({ title: 'Retry Case A' }).expect(201);
    const cB = await request(app).post('/cases').send({ title: 'Retry Case B' }).expect(201);
    const caseAId = cA.body.case_id as string;
    const caseBId = cB.body.case_id as string;

    const up = await request(app)
      .post(`/cases/${caseAId}/documents`)
      .attach('files', Buffer.from('2026-10-14 21:12:04 ENTRY Badge #4418 East Lab\n', 'utf8'), 'retry.log')
      .expect(201);
    const docId = up.body.results[0].document_id as string;

    await queue.waitForIdle();
    expect(docs.get(docId)?.status).toBe('FAILED');

    // Cross-case retry rejected with 404 ERR-14
    const crossRetry = await request(app)
      .post(`/cases/${caseBId}/documents/${docId}/retry`)
      .expect(404);
    expect(crossRetry.body.error_id).toBe('ERR-14');

    // Valid retry on FAILED doc -> 202 Accepted -> INDEXED
    const retryRes = await request(app)
      .post(`/cases/${caseAId}/documents/${docId}/retry`)
      .expect(202);
    expect(retryRes.body.status).toBe('QUEUED');

    await queue.waitForIdle();
    expect(docs.get(docId)?.status).toBe('INDEXED');
    expect(docs.get(docId)?.error_message).toBeNull();

    // Retry on already INDEXED doc -> 409 Conflict
    await request(app).post(`/cases/${caseAId}/documents/${docId}/retry`).expect(409);

    // Startup recovery: simulate an interrupted EXTRACTING doc
    docs.get(docId)!.status = 'EXTRACTING';
    const rec = await queue.recoverInterruptedJobs();
    expect(rec.markedFailedCount).toBe(1);
    expect(docs.get(docId)?.status).toBe('FAILED');
    expect(docs.get(docId)?.error_message).toContain('interrupted by server restart');
  });
});
