import crypto from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import {
  buildCaseStorageKey,
  computeSha256Hex,
  createEvidenceStorage,
  S3EvidenceStorage,
  type S3ClientLike,
} from '../src/storage/index.js';
import { TEST_AUTH_USER } from './test-auth.js';

function createMockS3Client(options?: { failDeletePrefix?: () => string | null }) {
  const objects = new Map<string, { body: Buffer; contentType?: string }>();
  const send = vi.fn(async (command: unknown) => {
    if (command instanceof PutObjectCommand) {
      const input = command.input;
      const body = Buffer.isBuffer(input.Body)
        ? input.Body
        : Buffer.from(input.Body as Uint8Array);
      objects.set(`${input.Bucket}/${input.Key}`, {
        body: Buffer.from(body),
        contentType: input.ContentType,
      });
      return {};
    }

    if (command instanceof GetObjectCommand) {
      const input = command.input;
      const entry = objects.get(`${input.Bucket}/${input.Key}`);
      if (!entry) {
        const err = new Error('The specified key does not exist.');
        err.name = 'NoSuchKey';
        throw err;
      }
      return {
        Body: {
          transformToByteArray: async () => new Uint8Array(entry.body),
        },
      };
    }

    if (command instanceof HeadObjectCommand) {
      const input = command.input;
      if (!objects.has(`${input.Bucket}/${input.Key}`)) {
        const err = Object.assign(new Error('Not Found'), {
          name: 'NotFound',
          $metadata: { httpStatusCode: 404 },
        });
        throw err;
      }
      return {};
    }

    if (command instanceof DeleteObjectCommand) {
      const input = command.input;
      const failPrefix = options?.failDeletePrefix?.();
      if (failPrefix && String(input.Key).startsWith(failPrefix)) {
        throw new Error('Simulated R2 503 with secret_token_xyz');
      }
      objects.delete(`${input.Bucket}/${input.Key}`);
      return {};
    }

    throw new Error('Unexpected S3 command');
  });

  return { client: { send } as S3ClientLike, send, objects };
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

function createInMemoryDb() {
  const cases = new Map<
    string,
    { case_id: string; title: string; description: string; created_at: string; updated_at: string }
  >();
  const docs = new Map<string, StoredDoc>();
  const segs = new Map<string, { segment_id: string; case_id: string; document_id: string }>();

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
    if (sql.startsWith('SELECT d.* FROM documents d INNER JOIN cases c')) {
      const rows = [...docs.values()].filter((d) => d.case_id === String(params[0]));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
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
        if (s.case_id === String(params[0]) && s.document_id === String(params[1])) segs.delete(id);
      }
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO segments')) {
      segs.set(String(params[0]), {
        segment_id: String(params[0]),
        case_id: String(params[1]),
        document_id: String(params[2]),
      });
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT stored_name FROM documents WHERE case_id = $1')) {
      const rows = [...docs.values()]
        .filter((d) => d.case_id === String(params[0]))
        .map((d) => ({ stored_name: d.stored_name }));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT case_id FROM cases WHERE case_id = $1')) {
      const c = cases.get(String(params[0]));
      return { rows: (c ? [{ case_id: c.case_id }] : []) as unknown as T[], rowCount: c ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('DELETE FROM cases WHERE case_id = $1')) {
      const id = String(params[0]);
      const existed = cases.delete(id);
      for (const [docId, d] of docs) if (d.case_id === id) docs.delete(docId);
      for (const [segId, s] of segs) if (s.case_id === id) segs.delete(segId);
      return { rows: [], rowCount: existed ? 1 : 0 } as unknown as QueryResult<T>;
    }
    if (
      sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2 RETURNING stored_name') ||
      sql.startsWith('DELETE FROM documents d USING cases c')
    ) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      docs.delete(d.document_id);
      for (const [segId, s] of segs) if (s.document_id === d.document_id) segs.delete(segId);
      return { rows: [{ stored_name: d.stored_name } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    throw new Error(`Unhandled SQL in upgrade3-s3-storage.test.ts: ${sql}`);
  }

  const client = { query: execute, release: () => undefined } as unknown as PoolClient;
  const pool = { query: execute, connect: async () => client } as unknown as Pool;
  return { pool, cases, docs, segs };
}

describe('Upgrade 3 Phase 3A — S3EvidenceStorage (Mocked S3 / R2 Offline Tests)', () => {
  it('supports putObject, getObject, exists, and deleteObject with case-prefixed keys and optional keyPrefix', async () => {
    const mock = createMockS3Client();
    const storage = new S3EvidenceStorage({
      bucket: 'vericase-test-bucket',
      keyPrefix: '/prod-evidence/',
      client: mock.client,
    });
    expect(storage.providerName).toBe('s3');

    const caseId = crypto.randomUUID();
    const key = buildCaseStorageKey(caseId, '.log');
    const bytes = Buffer.from('2026-10-14 21:12:04 ENTRY Badge #4418 East Lab', 'utf8');

    await storage.putObject(key, bytes, 'text/plain');
    expect(mock.objects.has(`vericase-test-bucket/prod-evidence/${key}`)).toBe(true);
    expect(await storage.exists(key)).toBe(true);
    expect((await storage.getObject(key))?.equals(bytes)).toBe(true);

    expect(await storage.deleteObject(key)).toEqual({ ok: true });
    expect(await storage.exists(key)).toBe(false);
    expect(await storage.getObject(key)).toBeNull();
  });

  it('handles missing objects cleanly (null/false/ok) and rejects invalid traversal keys before calling S3', async () => {
    const mock = createMockS3Client();
    const storage = new S3EvidenceStorage({
      bucket: 'vericase-test-bucket',
      client: mock.client,
    });

    const missingKey = buildCaseStorageKey(crypto.randomUUID(), '.txt');
    expect(await storage.getObject(missingKey)).toBeNull();
    expect(await storage.exists(missingKey)).toBe(false);
    // Missing legacy object on delete succeeds cleanly
    expect(await storage.deleteObject('legacy-missing.txt')).toEqual({ ok: true });

    mock.send.mockClear();
    const badKeys = ['../secret.txt', '/abs/key.txt', 'cases/bad-uuid/a.txt', 'a\\b.txt', 'a\0b.txt'];
    for (const bad of badKeys) {
      await expect(storage.putObject(bad, Buffer.from('x'), 'text/plain')).rejects.toThrow(
        /Unsafe storage key/,
      );
      await expect(storage.getObject(bad)).rejects.toThrow(/Unsafe storage key/);
      expect(await storage.exists(bad)).toBe(false);
      expect(await storage.deleteObject(bad)).toEqual({ ok: false, reason: 'unsafe_key' });
    }
    expect(mock.send).not.toHaveBeenCalled();
  });

  it('sanitizes unexpected provider errors without leaking credentials or endpoints', async () => {
    const failingClient: S3ClientLike = {
      send: vi.fn(async () => {
        throw new Error(
          'AccessDenied for AKIA_SENSITIVE_KEY at https://secret.r2.cloudflarestorage.com/bucket',
        );
      }),
    };
    const storage = new S3EvidenceStorage({
      bucket: 'vericase-test-bucket',
      client: failingClient,
    });
    const key = buildCaseStorageKey(crypto.randomUUID(), '.txt');

    for (const op of [
      () => storage.putObject(key, Buffer.from('abc'), 'text/plain'),
      () => storage.getObject(key),
      () => storage.exists(key),
    ]) {
      let caughtMsg = '';
      try {
        await op();
      } catch (err) {
        caughtMsg = err instanceof Error ? err.message : String(err);
      }
      expect(caughtMsg).toContain('Object storage');
      expect(caughtMsg).not.toContain('AKIA_SENSITIVE_KEY');
      expect(caughtMsg).not.toContain('r2.cloudflarestorage.com');
    }

    expect(await storage.deleteObject(key)).toEqual({ ok: false, reason: 'delete_failed' });
  });

  it('validates STORAGE_PROVIDER=s3 config strictly and constructs S3EvidenceStorage via factory', () => {
    // Missing required S3 env vars fails Zod validation cleanly
    expect(() => loadConfig({ NODE_ENV: 'test', STORAGE_PROVIDER: 's3' })).toThrow();
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        STORAGE_PROVIDER: 's3',
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        S3_ENDPOINT: 'ftp://invalid.example.com',
      }),
    ).toThrow();
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        STORAGE_PROVIDER: 's3',
        S3_BUCKET: 'b',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        S3_KEY_PREFIX: '../escape',
      }),
    ).toThrow();

    // Valid S3 config creates S3EvidenceStorage without making any network call
    const cfg = loadConfig({
      NODE_ENV: 'test',
      STORAGE_PROVIDER: 's3',
      S3_ENDPOINT: 'https://example-account.r2.cloudflarestorage.com',
      S3_REGION: 'auto',
      S3_BUCKET: 'vericase-evidence',
      S3_ACCESS_KEY_ID: 'test-access-key',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
      S3_FORCE_PATH_STYLE: 'false',
    });
    const storage = createEvidenceStorage(cfg);
    expect(storage.providerName).toBe('s3');
    expect(storage).toBeInstanceOf(S3EvidenceStorage);
  });

  it('integrates S3EvidenceStorage end-to-end with upload, SHA-256 retry check, and ERR-12 case deletion', async () => {
    let failPrefix: string | null = null;
    const mock = createMockS3Client({ failDeletePrefix: () => failPrefix });
    const storage = new S3EvidenceStorage({
      bucket: 'vericase-e2e-bucket',
      client: mock.client,
    });
    const db = createInMemoryDb();
    const cfg = loadConfig({ NODE_ENV: 'test', EMBEDDING_DIM: '64' });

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

    const caseA = (await request(app).post('/cases').send({ title: 'S3 Case A' })).body.case_id as string;
    const caseB = (await request(app).post('/cases').send({ title: 'S3 Case B' })).body.case_id as string;

    const bytesA = Buffer.from('Case A R2 evidence: Badge #4418 entered East Lab at 21:12:04.', 'utf8');
    const bytesB = Buffer.from('Case B R2 evidence: separate isolated case file content.', 'utf8');

    const upA = await request(app).post(`/cases/${caseA}/documents`).attach('files', bytesA, 'log_a.txt');
    const upB = await request(app).post(`/cases/${caseB}/documents`).attach('files', bytesB, 'log_b.txt');
    expect(upA.status).toBe(201);
    expect(upB.status).toBe(201);
    await queue.waitForIdle();

    const docAId = upA.body.results[0].document_id as string;
    const docBId = upB.body.results[0].document_id as string;
    const docA = db.docs.get(docAId)!;
    const docB = db.docs.get(docBId)!;

    expect(docA.status).toBe('INDEXED');
    expect(docA.storage_provider).toBe('s3');
    expect(docA.content_sha256).toBe(computeSha256Hex(bytesA));
    expect(docA.stored_name.startsWith(`cases/${caseA}/`)).toBe(true);

    // Simulate failed doc + tampered S3 bytes -> retry rejected with 422 ERR-03
    docA.status = 'FAILED';
    mock.objects.set(`vericase-e2e-bucket/${docA.stored_name}`, {
      body: Buffer.from('TAMPERED S3 OBJECT BYTES', 'utf8'),
      contentType: 'text/plain',
    });
    const tamperRetry = await request(app).post(`/cases/${caseA}/documents/${docAId}/retry`);
    expect(tamperRetry.status).toBe(422);
    expect(tamperRetry.body.error_id).toBe('ERR-03');

    // Simulate S3 delete failure on Case A -> 500 ERR-12, DB purged, Case B untouched
    failPrefix = `cases/${caseA}/`;
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const delA = await request(app).delete(`/cases/${caseA}`);
    errSpy.mockRestore();

    expect(delA.status).toBe(500);
    expect(delA.body).toMatchObject({
      error_id: 'ERR-12',
      case_id: caseA,
      database_deleted: true,
      failed_cleanup_count: 1,
    });
    expect(db.cases.has(caseA)).toBe(false);
    expect(db.cases.has(caseB)).toBe(true);
    expect(await storage.exists(docB.stored_name)).toBe(true);
  });
});
