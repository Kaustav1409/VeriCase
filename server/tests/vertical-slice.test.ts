import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { chunkPlainText } from '../src/ingestion/chunker.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';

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
  embedding_model_id: string;
}

function parsePgVector(str: string): number[] {
  return str
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((n) => Number(n));
}

function cosineSim(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/**
 * Lightweight in-memory pg.Pool test double implementing the exact SQL queries
 * used in Step 1, enforcing case_id filtering so vertical-slice tests run offline.
 */
function createInMemoryPool(): Pool {
  const cases = new Map<string, StoredCase>();
  const docs = new Map<string, StoredDoc>();
  const segs = new Map<string, StoredSeg>();

  async function execute<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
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

    if (sql.startsWith('SELECT c.case_id') && sql.includes('WHERE c.case_id = $1')) {
      const found = cases.get(String(params[0]));
      if (!found) return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      const caseDocs = [...docs.values()].filter((d) => d.case_id === found.case_id);
      const row = {
        ...found,
        document_count: caseDocs.length,
        indexed_count: caseDocs.filter((d) => d.status === 'INDEXED').length,
      };
      return { rows: [row as unknown as T], rowCount: 1 } as QueryResult<T>;
    }

    if (sql.startsWith('SELECT c.case_id')) {
      const rows = [...cases.values()].map((c) => {
        const caseDocs = [...docs.values()].filter((d) => d.case_id === c.case_id);
        return {
          ...c,
          document_count: caseDocs.length,
          indexed_count: caseDocs.filter((d) => d.status === 'INDEXED').length,
        };
      });
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }

    if (sql.startsWith('DELETE FROM cases WHERE case_id = $1')) {
      const id = String(params[0]);
      const existed = cases.delete(id);
      for (const [k, d] of docs) if (d.case_id === id) docs.delete(k);
      for (const [k, s] of segs) if (s.case_id === id) segs.delete(k);
      return { rows: [], rowCount: existed ? 1 : 0 } as unknown as QueryResult<T>;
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

    if (sql.startsWith('SELECT * FROM documents WHERE case_id = $1 AND document_id = $2')) {
      const d = docs.get(String(params[1]));
      const match = d && d.case_id === String(params[0]) ? [d] : [];
      return { rows: match as unknown as T[], rowCount: match.length } as QueryResult<T>;
    }

    if (sql.startsWith('SELECT * FROM documents WHERE case_id = $1')) {
      const match = [...docs.values()].filter((d) => d.case_id === String(params[0]));
      return { rows: match as unknown as T[], rowCount: match.length } as QueryResult<T>;
    }

    if (sql.startsWith("SELECT COUNT(*)::int AS count FROM documents WHERE case_id = $1 AND status = 'INDEXED'")) {
      const count = [...docs.values()].filter(
        (d) => d.case_id === String(params[0]) && d.status === 'INDEXED',
      ).length;
      return { rows: [{ count } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }

    if (sql.startsWith('UPDATE documents SET status = \'INDEXED\'')) {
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
        if (params[4] !== null && params[4] !== undefined) d.segment_count = Number(params[4]);
      }
      return { rows: [], rowCount: d ? 1 : 0 } as unknown as QueryResult<T>;
    }

    if (sql.startsWith('DELETE FROM documents WHERE case_id = $1 AND document_id = $2')) {
      const d = docs.get(String(params[1]));
      if (!d || d.case_id !== String(params[0])) {
        return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
      }
      docs.delete(d.document_id);
      for (const [k, s] of segs) if (s.document_id === d.document_id) segs.delete(k);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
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
        embedding: parsePgVector(String(params[10])),
        embedding_model_id: String(params[11]),
      };
      segs.set(row.segment_id, row);
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }

    if (sql.includes('FROM segments s INNER JOIN documents d')) {
      const caseId = String(params[0]);
      const qVec = parsePgVector(String(params[1]));
      const topK = Number(params[2]);
      const candidates = [...segs.values()]
        .filter((s) => {
          const d = docs.get(s.document_id);
          return s.case_id === caseId && d && d.case_id === caseId && d.status === 'INDEXED';
        })
        .map((s) => {
          const d = docs.get(s.document_id)!;
          return {
            segment_id: s.segment_id,
            case_id: s.case_id,
            document_id: s.document_id,
            filename: d.filename,
            chunk_index: s.chunk_index,
            content: s.content,
            page_number: s.page_number,
            line_start: s.line_start,
            line_end: s.line_end,
            char_start: s.char_start,
            char_end: s.char_end,
            similarity: cosineSim(s.embedding, qVec),
          };
        })
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, topK);

      return { rows: candidates as unknown as T[], rowCount: candidates.length } as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in in-memory pool: ${sql}`);
  }

  const client = {
    query: execute,
    release: () => undefined,
  } as unknown as PoolClient;

  return {
    query: execute,
    connect: async () => client,
  } as unknown as Pool;
}

describe('Step 1 — Vertical Slice (chunk -> embed -> upload -> ask -> cited answer)', () => {
  const tmpUploads = path.join(os.tmpdir(), `vericase-test-${Date.now()}`);
  const cfg = loadConfig({
    ...process.env,
    EMBEDDING_PROVIDER: 'mock',
    LLM_PROVIDER: 'mock',
    EMBEDDING_DIM: '128',
    UPLOADS_DIR: tmpUploads,
  });

  afterAll(async () => {
    await fs.rm(tmpUploads, { recursive: true, force: true });
  });

  it('chunks plain text on line boundaries with exact line and char offsets', () => {
    const sample = [
      '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab',
      '2026-10-14 21:45:19 LOGIN Workstation WK-09 Marcus Vance',
      '2026-10-14 22:14:09 EXIT Badge #4418 East Lab',
    ].join('\n');

    const chunks = chunkPlainText(sample, { maxTokens: 200, overlapRatio: 0.15 });
    expect(chunks.length).toBe(1);
    expect(chunks[0].lineStart).toBe(1);
    expect(chunks[0].lineEnd).toBe(3);
    expect(chunks[0].charStart).toBe(0);
    expect(chunks[0].content).toContain('Badge #4418');
  });

  it('runs end-to-end .txt upload, indexing, grounded Q&A with citations, abstention, and case isolation', async () => {
    const pool = createInMemoryPool();
    const app = createApp({
      pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
    });

    // 1. Create Case A and Case B
    const caseARes = await request(app)
      .post('/cases')
      .send({ title: 'Case 042 — Meridian Lab', description: 'Vertical slice test' })
      .expect(201);
    const caseAId = caseARes.body.case_id as string;

    const caseBRes = await request(app)
      .post('/cases')
      .send({ title: 'Case 099 — Unrelated Case' })
      .expect(201);
    const caseBId = caseBRes.body.case_id as string;

    // 2. Asking before uploading documents returns ERR-10
    const emptyAsk = await request(app)
      .post(`/cases/${caseAId}/ask`)
      .send({ question: 'Who swiped Badge #4418?' })
      .expect(400);
    expect(emptyAsk.body.error_id).toBe('ERR-10');

    // 3. Upload a .txt evidence file to Case A
    const logContent = [
      '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door (Marcus Vance)',
      '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door (Marcus Vance)',
    ].join('\n');

    const uploadRes = await request(app)
      .post(`/cases/${caseAId}/documents`)
      .attach('files', Buffer.from(logContent, 'utf8'), 'badge_access.txt')
      .expect(201);

    expect(uploadRes.body.results[0].status).toBe('INDEXED');

    // 4. Ask a supported question in Case A -> grounded answer + validated citations + verbatim excerpts
    const askRes = await request(app)
      .post(`/cases/${caseAId}/ask`)
      .send({ question: 'What time was Badge #4418 swiped at East Lab?' })
      .expect(200);

    expect(askRes.body.status).toBe('ANSWERED');
    expect(askRes.body.citations.length).toBeGreaterThanOrEqual(1);
    expect(askRes.body.citations[0].filename).toBe('badge_access.txt');
    expect(askRes.body.excerpts[0].content).toContain('Badge #4418');
    expect(askRes.body.excerpts[0].location).toBe('Lines 1-2');

    // 5. Ask an unrelated question in Case A -> ABSTAINED with zero citations
    const abstainRes = await request(app)
      .post(`/cases/${caseAId}/ask`)
      .send({ question: 'What vehicle license plate left the parking garage?' })
      .expect(200);
    expect(abstainRes.body.status).toBe('ABSTAINED');
    expect(abstainRes.body.citations).toEqual([]);

    // 6. Case isolation: upload distinct file to Case B and verify Case A facts never leak
    await request(app)
      .post(`/cases/${caseBId}/documents`)
      .attach('files', Buffer.from('Routine cafeteria inventory report: 40 coffee mugs.', 'utf8'), 'cafeteria.txt')
      .expect(201);

    const isolatedAsk = await request(app)
      .post(`/cases/${caseBId}/ask`)
      .send({ question: 'When did Marcus Vance swipe Badge #4418?' })
      .expect(200);
    expect(isolatedAsk.body.status).toBe('ABSTAINED');
    expect(isolatedAsk.body.citations).toEqual([]);
  });
});
