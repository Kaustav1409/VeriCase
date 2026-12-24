import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { CaseRepository } from '../src/cases/repository.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import type { IngestionQueue } from '../src/ingestion/queue.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { buildFtsQuery } from '../src/retrieval/hybrid.js';
import { RetrievalRepository } from '../src/retrieval/repository.js';
import { buildTestPdf } from './pdf-fixture.js';

const RUN_LIVE = process.env.RUN_LIVE_DB_TESTS === 'true';

describe.skipIf(!RUN_LIVE)('Task 2.4 — Live Neon PostgreSQL Hybrid Retrieval Integration', () => {
  const runTag = crypto.randomUUID().slice(0, 8);
  const tmpUploads = path.join(os.tmpdir(), `vericase-neon-test-${runTag}`);
  const cfg = loadConfig({
    ...process.env,
    EMBEDDING_PROVIDER: 'mock',
    LLM_PROVIDER: 'mock',
    UPLOADS_DIR: tmpUploads,
  });

  const pool = createPool(cfg.databaseUrl);
  const caseRepo = new CaseRepository(pool);
  const retrievalRepo = new RetrievalRepository(pool);
  const createdCaseIds: string[] = [];

  afterAll(async () => {
    // Cleanup strictly targets ONLY the temporary cases created by this test run
    for (const id of createdCaseIds) {
      await caseRepo.deleteOwned(id, '00000000-0000-4000-8000-000000000001');
    }
    await pool.end();
    await fs.rm(tmpUploads, { recursive: true, force: true });
  });

  it('verifies real Postgres pgvector + tsvector(simple) FTS on Badge #4418, 22:14:09, 192.168.1.44, ERR_5042, Layer-1 abstention & isolation', async () => {
    const app = createApp({
      pool,
      cfg,
      embedder: new MockEmbeddingProvider(cfg.embeddingDim),
      llm: new MockLlmProvider(),
    });

    // 1. Create two isolated temporary test cases
    const caseARes = await request(app)
      .post('/cases')
      .send({ title: `[TEST-NEON-HYBRID-${runTag}] Case A` })
      .expect(201);
    const caseAId = caseARes.body.case_id as string;
    createdCaseIds.push(caseAId);

    const caseBRes = await request(app)
      .post('/cases')
      .send({ title: `[TEST-NEON-HYBRID-${runTag}] Case B` })
      .expect(201);
    const caseBId = caseBRes.body.case_id as string;
    createdCaseIds.push(caseBId);

    // 2. Upload fictional forensic log to Case A and unrelated note to Case B
    const forensicLog = [
      '2026-10-14 21:12:04 ENTRY Badge #4418 East Lab Door (Marcus Vance)',
      '2026-10-14 21:44:10 NET_AUTH 192.168.1.44 backup job failed with ERR_5042',
      '2026-10-14 22:14:09 EXIT Badge #4418 East Lab Door (Marcus Vance)',
    ].join('\n');

    const pdfReport = buildTestPdf([
      'Meridian Lab Incident Report Page 1: After-hours entry investigated.',
      'Meridian Lab Incident Report Page 2: Magnetic lock scratches observed at rear entry.',
    ]);
    const witnessMd = Buffer.from('# Witness Statement\n\nElena saw Marcus Vance leave around 21:30.\n', 'utf8');

    const upA = await request(app)
      .post(`/cases/${caseAId}/documents`)
      .attach('files', Buffer.from(forensicLog, 'utf8'), 'badge_access.log')
      .attach('files', pdfReport, 'incident_report.pdf')
      .attach('files', witnessMd, 'witness_elena.md')
      .expect(201);
    expect(upA.body.results.every((r: { status: string }) => r.status === 'QUEUED')).toBe(true);

    const upB = await request(app)
      .post(`/cases/${caseBId}/documents`)
      .attach('files', Buffer.from('Cafeteria order: 50 paper cups delivered Tuesday.', 'utf8'), 'cafeteria.txt')
      .expect(201);
    expect(upB.body.results[0].status).toBe('QUEUED');

    await (app.locals.ingestionQueue as IngestionQueue).waitForIdle();

    const docsA = await request(app).get(`/cases/${caseAId}/documents`).expect(200);
    expect(docsA.body.documents.every((d: { status: string }) => d.status === 'INDEXED')).toBe(true);
    const pdfDoc = docsA.body.documents.find((d: { filename: string }) => d.filename === 'incident_report.pdf');
    expect(pdfDoc.page_count).toBe(2);

    // 3. Verify real PostgreSQL tsvector('simple') FTS matches all 4 exact forensic tokens in Case A
    for (const tokenQuery of ['Badge #4418', '22:14:09', '192.168.1.44', 'ERR_5042']) {
      const ftsQ = buildFtsQuery(tokenQuery);
      expect(ftsQ).not.toBeNull();
      const hits = await retrievalRepo.searchByFullText(caseAId, ftsQ!, 10, '00000000-0000-4000-8000-000000000001');
      expect(hits.length).toBeGreaterThanOrEqual(1);
      expect(hits[0].case_id).toBe(caseAId);
    }

    // 4. Verify end-to-end /ask returns grounded answer with validated citation & verbatim excerpt
    const askRes = await request(app)
      .post(`/cases/${caseAId}/ask`)
      .send({ question: 'Which IP address logged ERR_5042 and when did Badge #4418 exit?' })
      .expect(200);
    expect(askRes.body.status).toBe('ANSWERED');
    expect(askRes.body.citations.length).toBeGreaterThanOrEqual(1);
    expect(askRes.body.excerpts[0].content).toContain('ERR_5042');

    // 5. Verify Layer-1 abstention on absent fact in Case A
    const abstainA = await request(app)
      .post(`/cases/${caseAId}/ask`)
      .send({ question: 'What helicopter tail number landed on the roof?' })
      .expect(200);
    expect(abstainA.body.status).toBe('ABSTAINED');
    expect(abstainA.body.citations).toEqual([]);
    expect(abstainA.body.excerpts).toEqual([]);

    // 6. Verify strict cross-case isolation on real Neon DB
    const isolatedB = await request(app)
      .post(`/cases/${caseBId}/ask`)
      .send({ question: 'What happened with Badge #4418 and ERR_5042?' })
      .expect(200);
    expect(isolatedB.body.status).toBe('ABSTAINED');
    expect(isolatedB.body.citations).toEqual([]);
  }, 30000);
});
