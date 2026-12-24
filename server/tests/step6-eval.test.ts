import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import type { AnsweringService, AskWithDiagnosticsResult } from '../src/answering/service.js';
import { createApp } from '../src/app.js';
import { CaseRepository } from '../src/cases/repository.js';
import { SAMPLE_CASE_TITLE, SAMPLE_FILENAMES } from '../src/cases/sample-loader.js';
import { loadConfig } from '../src/config.js';
import { DocumentRepository } from '../src/documents/repository.js';
import { MockEmbeddingProvider } from '../src/embedding-adapter/mock.js';
import { CASE_042_EVAL_DATASET } from '../src/eval/dataset.js';
import {
  computeEvalSummaryMetrics,
  computeMedianLatency,
  computeQuestionRecallAtK,
  evaluateQuestionResult,
} from '../src/eval/metrics.js';
import { EvalRepository } from '../src/eval/repository.js';
import { EvalService } from '../src/eval/service.js';
import { extractPdfPages } from '../src/ingestion/extractors.js';
import { MockLlmProvider } from '../src/llm-adapter/mock.js';
import { TEST_AUTH_USER } from './test-auth.js';

interface StoredEvalRun {
  run_id: string;
  created_at: string;
  summary_json: unknown;
}

interface StoredEvalResult {
  run_id: string;
  eval_id: string;
  expected_status: string;
  actual_status: string;
  passed: boolean;
  details_json: unknown;
}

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

function createEvalInMemoryPool() {
  const cases = new Map<string, StoredCase>();
  const docs = new Map<string, StoredDoc>();
  const evalRuns = new Map<string, StoredEvalRun>();
  const evalResults: StoredEvalResult[] = [];
  const advisoryLocks = new Set<string>();
  let seq = 0;

  async function execute<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> {
    const sql = text.replace(/\s+/g, ' ').trim();

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 } as unknown as QueryResult<T>;
    }
    if (sql.startsWith('SELECT pg_try_advisory_lock')) {
      const key = String(params[0] ?? '');
      if (advisoryLocks.has(key)) {
        return { rows: [{ acquired: false } as unknown as T], rowCount: 1 } as QueryResult<T>;
      }
      advisoryLocks.add(key);
      return { rows: [{ acquired: true } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT pg_advisory_unlock')) {
      const key = String(params[0] ?? '');
      advisoryLocks.delete(key);
      return { rows: [{ pg_advisory_unlock: true } as unknown as T], rowCount: 1 } as QueryResult<T>;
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
    if (
      sql.startsWith('SELECT * FROM documents WHERE case_id = $1') ||
      sql.startsWith('SELECT d.* FROM documents d INNER JOIN cases c')
    ) {
      const rows = [...docs.values()].filter((d) => d.case_id === String(params[0]));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO eval_runs')) {
      seq += 1;
      const createdAt = new Date(Date.UTC(2026, 9, 15, 10, 0, seq)).toISOString();
      const row: StoredEvalRun = {
        run_id: String(params[0]),
        created_at: createdAt,
        summary_json: JSON.parse(String(params[1])),
      };
      evalRuns.set(row.run_id, row);
      return { rows: [{ created_at: createdAt } as unknown as T], rowCount: 1 } as QueryResult<T>;
    }
    if (sql.startsWith('INSERT INTO eval_results')) {
      evalResults.push({
        run_id: String(params[0]),
        eval_id: String(params[1]),
        expected_status: String(params[2]),
        actual_status: String(params[3]),
        passed: Boolean(params[4]),
        details_json: JSON.parse(String(params[5])),
      });
      return { rows: [], rowCount: 1 } as unknown as QueryResult<T>;
    }
    if (
      sql.startsWith('SELECT run_id, created_at, summary_json FROM eval_runs ORDER BY created_at DESC') ||
      sql.startsWith('SELECT run_id, created_at, summary_json FROM eval_runs WHERE owner_user_id = $1')
    ) {
      const limit = Number(sql.includes('owner_user_id') ? params[1] : params[0]);
      const rows = [...evalRuns.values()]
        .sort(
          (a, b) =>
            b.created_at.localeCompare(a.created_at) || b.run_id.localeCompare(a.run_id),
        )
        .slice(0, limit);
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT run_id, created_at, summary_json FROM eval_runs WHERE run_id = $1')) {
      const row = evalRuns.get(String(params[0]));
      return { rows: row ? ([row] as unknown as T[]) : [], rowCount: row ? 1 : 0 } as QueryResult<T>;
    }
    if (sql.startsWith('SELECT eval_id, expected_status, actual_status, passed, details_json FROM eval_results WHERE run_id = $1')) {
      const rows = evalResults
        .filter((r) => r.run_id === String(params[0]))
        .sort((a, b) => a.eval_id.localeCompare(b.eval_id));
      return { rows: rows as unknown as T[], rowCount: rows.length } as QueryResult<T>;
    }

    throw new Error(`Unhandled SQL in Step 6.3 eval test double: ${sql}`);
  }

  const client = { query: execute, release: () => undefined } as unknown as PoolClient;
  const pool = { query: execute, connect: async () => client } as unknown as Pool;

  function seedCase042(indexedFilenames: readonly string[] = SAMPLE_FILENAMES): string {
    const caseId = crypto.randomUUID();
    const now = new Date().toISOString();
    cases.set(caseId, {
      case_id: caseId,
      title: SAMPLE_CASE_TITLE,
      description: 'Seeded Case 042',
      created_at: now,
      updated_at: now,
    });
    for (const filename of indexedFilenames) {
      const docId = crypto.randomUUID();
      docs.set(docId, {
        document_id: docId,
        case_id: caseId,
        filename,
        stored_name: `${docId}-${filename}`,
        mime_type: filename.endsWith('.pdf') ? 'application/pdf' : 'text/plain',
        size_bytes: 512,
        status: 'INDEXED',
        error_message: null,
        page_count: filename.endsWith('.pdf') ? 3 : null,
        segment_count: 2,
        uploaded_at: now,
        indexed_at: now,
      });
    }
    return caseId;
  }

  return { pool, cases, docs, evalRuns, evalResults, advisoryLocks, seedCase042 };
}

describe('Step 6.3 — FR-22 Evaluation Dataset & Ground-Truth Verification', () => {
  it('defines all 12 benchmark entries (EVAL-01..EVAL-12) and verifies every expected substring exists in the generated Case 042 files', async () => {
    expect(CASE_042_EVAL_DATASET).toHaveLength(12);
    expect(CASE_042_EVAL_DATASET.map((d) => d.eval_id)).toEqual([
      'EVAL-01',
      'EVAL-02',
      'EVAL-03',
      'EVAL-04',
      'EVAL-05',
      'EVAL-06',
      'EVAL-07',
      'EVAL-08',
      'EVAL-09',
      'EVAL-10',
      'EVAL-11',
      'EVAL-12',
    ]);

    const sampleDir = path.resolve(process.cwd(), '..', 'sample-data', 'case-042');
    const fileTextByName = new Map<string, string>();

    for (const filename of SAMPLE_FILENAMES) {
      const fullPath = path.join(sampleDir, filename);
      if (filename.endsWith('.pdf')) {
        const pdfBuffer = await fs.readFile(fullPath);
        const extracted = await extractPdfPages(pdfBuffer);
        fileTextByName.set(filename, extracted.pages.map((p) => p.text).join('\n'));
      } else {
        fileTextByName.set(filename, await fs.readFile(fullPath, 'utf8'));
      }
    }

    for (const item of CASE_042_EVAL_DATASET) {
      for (const doc of item.expected_docs) {
        expect(fileTextByName.has(doc)).toBe(true);
      }
      if (item.expected_substrings.length > 0) {
        const combinedDocText = item.expected_docs
          .map((d) => fileTextByName.get(d) ?? '')
          .join('\n')
          .toLowerCase();
        for (const sub of item.expected_substrings) {
          expect(combinedDocText).toContain(sub.toLowerCase());
        }
      }
    }
  });
});

describe('Step 6.3 — Four-Part Pass Rule & FR-22 Metrics', () => {
  it('enforces the strict four-part pass rule and EVAL-03 OR-group document requirement', () => {
    const eval01 = CASE_042_EVAL_DATASET[0];
    const eval03 = CASE_042_EVAL_DATASET[2];

    // All 4 parts pass
    const pass01 = evaluateQuestionResult({
      item: eval01,
      actualStatus: 'ANSWERED',
      answerText: 'Badge #4418 entered at 21:12:04 [1].',
      uncertaintyNotes: null,
      citedDocs: ['badge_access.log'],
      citedExcerptContents: ['2026-10-14 21:12:04 ENTRY Badge #4418'],
      retrievedDocs: ['badge_access.log'],
      citationsValid: true,
      citationCount: 1,
      latencyMs: 120,
    });
    expect(pass01.passed).toBe(true);
    expect(pass01.recall_at_k).toBe(1);

    // Part 1 fails (wrong status)
    expect(
      evaluateQuestionResult({
        item: eval01,
        actualStatus: 'PARTIAL',
        answerText: 'Badge #4418 entered at 21:12:04 [1].',
        uncertaintyNotes: null,
        citedDocs: ['badge_access.log'],
        citedExcerptContents: [],
        retrievedDocs: ['badge_access.log'],
        citationsValid: true,
        citationCount: 1,
        latencyMs: 100,
      }).passed,
    ).toBe(false);

    // Part 2 fails (missing expected doc cited), even if retrieved
    const missingCite = evaluateQuestionResult({
      item: eval01,
      actualStatus: 'ANSWERED',
      answerText: 'Badge #4418 entered at 21:12 [1].',
      uncertaintyNotes: null,
      citedDocs: ['team_chat.txt'],
      citedExcerptContents: [],
      retrievedDocs: ['badge_access.log', 'team_chat.txt'],
      citationsValid: true,
      citationCount: 1,
      latencyMs: 100,
    });
    expect(missingCite.passed).toBe(false);
    expect(missingCite.expected_docs_matched).toBe(false);
    // Recall@K uses retrieved candidates, NOT final citations!
    expect(missingCite.recall_at_k).toBe(1);

    // Part 3 fails (missing expected substring in answer and cited excerpts)
    expect(
      evaluateQuestionResult({
        item: eval01,
        actualStatus: 'ANSWERED',
        answerText: 'Badge #4418 entered the lab [1].',
        uncertaintyNotes: null,
        citedDocs: ['badge_access.log'],
        citedExcerptContents: ['ENTRY Badge #4418 East Lab'],
        retrievedDocs: ['badge_access.log'],
        citationsValid: true,
        citationCount: 1,
        latencyMs: 100,
      }).passed,
    ).toBe(false);

    // Part 4 fails (citation validation failed)
    expect(
      evaluateQuestionResult({
        item: eval01,
        actualStatus: 'ANSWERED',
        answerText: 'Badge #4418 entered at 21:12 [1].',
        uncertaintyNotes: null,
        citedDocs: ['badge_access.log'],
        citedExcerptContents: [],
        retrievedDocs: ['badge_access.log'],
        citationsValid: false,
        citationCount: 1,
        latencyMs: 100,
      }).passed,
    ).toBe(false);

    // EVAL-03 accepts incident_report.pdf + team_chat.txt OR badge_access.log + team_chat.txt
    const pass03WithIncident = evaluateQuestionResult({
      item: eval03,
      actualStatus: 'ANSWERED',
      answerText: 'Marcus Vance entered and checked the backup rack [1][2].',
      uncertaintyNotes: null,
      citedDocs: ['incident_report.pdf', 'team_chat.txt'],
      citedExcerptContents: [],
      retrievedDocs: ['incident_report.pdf', 'team_chat.txt'],
      citationsValid: true,
      citationCount: 2,
      latencyMs: 150,
    });
    expect(pass03WithIncident.passed).toBe(true);
    expect(pass03WithIncident.recall_at_k).toBe(1);
  });

  it('computes exact median latency for odd, even (12-item average of 6th and 7th), and empty arrays', () => {
    expect(computeMedianLatency([])).toBe(0);
    expect(computeMedianLatency([500, 100, 300])).toBe(300);
    // 12 sorted values: 100,200,300,400,500, 600, 700, 800,900,1000,1100,1200 -> (600+700)/2 = 650
    expect(
      computeMedianLatency([1200, 100, 900, 400, 700, 200, 1100, 600, 300, 1000, 500, 800]),
    ).toBe(650);
  });

  it('computes abstention_accuracy (1.0 when 0 expected abstentions), false_abstention_rate, citation_validity, and Recall@K', () => {
    expect(computeQuestionRecallAtK([], ['badge_access.log'])).toBeNull();
    expect(
      computeQuestionRecallAtK(['it_audit_notes.txt', 'witness_statement_elena.md'], [
        'it_audit_notes.txt',
      ]),
    ).toBe(0.5);

    const noAbstentionExpected = [
      evaluateQuestionResult({
        item: CASE_042_EVAL_DATASET[0],
        actualStatus: 'ANSWERED',
        answerText: '21:12',
        uncertaintyNotes: null,
        citedDocs: ['badge_access.log'],
        citedExcerptContents: [],
        retrievedDocs: ['badge_access.log'],
        citationsValid: true,
        citationCount: 1,
        latencyMs: 200,
      }),
    ];
    expect(computeEvalSummaryMetrics(noAbstentionExpected).abstention_accuracy).toBe(1.0);

    // Mix: 2 expected abstentions (1 right, 1 wrong -> 0.5), 2 non-abstentions (1 false abstention -> 0.5),
    // 3/4 citation valid (0.75), Recall@K avg of (1.0, 0.5) = 0.75
    const mixed = [
      evaluateQuestionResult({
        item: CASE_042_EVAL_DATASET[0], // ANSWERED
        actualStatus: 'ABSTAINED', // false abstention!
        answerText: 'Insufficient evidence.',
        uncertaintyNotes: null,
        citedDocs: [],
        citedExcerptContents: [],
        retrievedDocs: ['badge_access.log'], // retrieved = 1.0 despite abstaining
        citationsValid: true,
        citationCount: 0,
        latencyMs: 100,
      }),
      evaluateQuestionResult({
        item: CASE_042_EVAL_DATASET[3], // ANSWERED (2 docs)
        actualStatus: 'ANSWERED',
        answerText: 'WK-09 and Elena',
        uncertaintyNotes: null,
        citedDocs: ['it_audit_notes.txt'],
        citedExcerptContents: [],
        retrievedDocs: ['it_audit_notes.txt'], // 1/2 = 0.5
        citationsValid: false,
        citationCount: 1,
        latencyMs: 300,
      }),
      evaluateQuestionResult({
        item: CASE_042_EVAL_DATASET[6], // ABSTAINED
        actualStatus: 'ABSTAINED',
        answerText: 'No license plate.',
        uncertaintyNotes: null,
        citedDocs: [],
        citedExcerptContents: [],
        retrievedDocs: [],
        citationsValid: true,
        citationCount: 0,
        latencyMs: 200,
      }),
      evaluateQuestionResult({
        item: CASE_042_EVAL_DATASET[7], // ABSTAINED
        actualStatus: 'ANSWERED',
        answerText: 'Argentina',
        uncertaintyNotes: null,
        citedDocs: [],
        citedExcerptContents: [],
        retrievedDocs: [],
        citationsValid: true,
        citationCount: 0,
        latencyMs: 400,
      }),
    ];

    const summary = computeEvalSummaryMetrics(mixed);
    expect(summary.abstention_accuracy).toBe(0.5);
    expect(summary.false_abstention_rate).toBe(0.5);
    expect(summary.citation_validity).toBe(0.75);
    expect(summary.recall_at_k).toBe(0.75);
    expect(summary.median_latency_ms).toBe(250);
  });
});

describe('Step 6.3 — EvalService Execution, Pacing, Errors, Busy Lock & Persistence', () => {
  it('runs EVAL-01..EVAL-12 sequentially with pacing, computes Recall@K from retrieved candidates, persists run/results, and serves history/detail', async () => {
    const db = createEvalInMemoryPool();
    const caseId = db.seedCase042();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '1500' });

    const callOrder: string[] = [];
    const sleepCalls: number[] = [];
    let clock = 1_700_000_000_000;

    const mockAnswering = {
      askWithDiagnostics: vi.fn(
        async (_cId: string, question: string): Promise<AskWithDiagnosticsResult> => {
          const item = CASE_042_EVAL_DATASET.find((d) => d.question === question)!;
          callOrder.push(item.eval_id);
          clock += 100; // deterministic 100ms latency per question

          if (item.expected_status === 'ABSTAINED') {
            return {
              response: {
                turn_id: crypto.randomUUID(),
                status: 'ABSTAINED',
                answer_text: 'Insufficient evidence in the case files.',
                uncertainty_notes: 'Not present.',
                citations: [],
                excerpts: [],
              },
              diagnostics: {
                retrieved_docs: [],
                retrieved_segment_count: 0,
                best_vector_similarity: 0.1,
                fts_match_count: 0,
                layer1_abstained: true,
                citations_valid: true,
                retry_attempted: false,
              },
            };
          }

          const citedDocs = item.expected_doc_requirements.map((req) =>
            typeof req === 'string' ? req : req[0],
          );
          return {
            response: {
              turn_id: crypto.randomUUID(),
              status: item.expected_status,
              answer_text: `Evidence states: ${item.expected_substrings.join(', ')} [1].`,
              uncertainty_notes: null,
              citations: citedDocs.map((filename, idx) => ({
                citation_number: idx + 1,
                segment_id: crypto.randomUUID(),
                document_id: crypto.randomUUID(),
                filename,
                location_label: 'Line 1',
                supported_claim: item.expected_substrings[0] ?? 'fact',
              })),
              excerpts: citedDocs.map((filename, idx) => ({
                citation_number: idx + 1,
                segment_id: crypto.randomUUID(),
                document_id: crypto.randomUUID(),
                filename,
                location_label: 'Line 1',
                content: `Excerpt containing ${item.expected_substrings.join(' ')}`,
                highlight_start: null,
                highlight_end: null,
              })),
            },
            diagnostics: {
              retrieved_docs: [...citedDocs, 'team_chat.txt'],
              retrieved_segment_count: 3,
              best_vector_similarity: 0.82,
              fts_match_count: 2,
              layer1_abstained: false,
              citations_valid: true,
              retry_attempted: false,
            },
          };
        },
      ),
    } as unknown as AnsweringService;

    const evalRepo = new EvalRepository(db.pool);
    const evalService = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      mockAnswering,
      evalRepo,
      cfg,
      {
        sleepFn: async (ms) => {
          sleepCalls.push(ms);
        },
        nowFn: () => clock,
        embeddingModelId: 'mock-embedding',
        llmModelId: 'mock-llm',
      },
    );

    const detail = await evalService.runEvaluation(undefined, TEST_AUTH_USER.user_id);

    // Sequential order EVAL-01..EVAL-12 and 11 pacing sleeps of 1500ms
    expect(callOrder).toEqual(CASE_042_EVAL_DATASET.map((d) => d.eval_id));
    expect(sleepCalls).toHaveLength(11);
    expect(sleepCalls.every((ms) => ms === 1500)).toBe(true);

    expect(detail.summary.case_id).toBe(caseId);
    expect(detail.summary.status).toBe('COMPLETED');
    expect(detail.summary.total_questions).toBe(12);
    expect(detail.summary.passed_count).toBe(12);
    expect(detail.summary.failed_count).toBe(0);
    expect(detail.summary.error_count).toBe(0);
    expect(detail.summary.metrics.abstention_accuracy).toBe(1);
    expect(detail.summary.metrics.false_abstention_rate).toBe(0);
    expect(detail.summary.metrics.citation_validity).toBe(1);
    expect(detail.summary.metrics.recall_at_k).toBe(1);
    expect(detail.summary.metrics.median_latency_ms).toBe(100);

    // Persisted in eval_runs and eval_results
    expect(db.evalRuns.size).toBe(1);
    expect(db.evalResults).toHaveLength(12);

    const list = await evalService.listRuns(20, TEST_AUTH_USER.user_id);
    expect(list).toHaveLength(1);
    expect(list[0].run_id).toBe(detail.run_id);

    const fetched = await evalService.getRun(detail.run_id, TEST_AUTH_USER.user_id);
    expect(fetched?.results).toHaveLength(12);
    expect(fetched?.results[0].eval_id).toBe('EVAL-01');
  });

  it('records provider exceptions and citation validation failures honestly without fabricating metrics', async () => {
    const db = createEvalInMemoryPool();
    db.seedCase042();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '0' });

    const mockAnswering = {
      askWithDiagnostics: vi.fn(
        async (_cId: string, question: string): Promise<AskWithDiagnosticsResult> => {
          const item = CASE_042_EVAL_DATASET.find((d) => d.question === question)!;
          if (item.eval_id === 'EVAL-01') {
            const err = new Error('AI response service is temporarily unavailable.') as Error & {
              errorId: string;
              statusCode: number;
            };
            err.errorId = 'ERR-07';
            err.statusCode = 503;
            throw err;
          }
          if (item.eval_id === 'EVAL-02') {
            // Citation validation gate failed after silent retry (ERR-09 fallback)
            return {
              response: {
                turn_id: crypto.randomUUID(),
                status: 'ABSTAINED',
                answer_text: 'Response withheld because citations could not be verified.',
                uncertainty_notes: 'Insufficient verified citation support.',
                citations: [],
                excerpts: [],
              },
              diagnostics: {
                retrieved_docs: ['incident_report.pdf'],
                retrieved_segment_count: 1,
                best_vector_similarity: 0.78,
                fts_match_count: 1,
                layer1_abstained: false,
                citations_valid: false,
                retry_attempted: true,
              },
            };
          }
          return {
            response: {
              turn_id: crypto.randomUUID(),
              status: 'ABSTAINED',
              answer_text: 'Insufficient evidence.',
              uncertainty_notes: null,
              citations: [],
              excerpts: [],
            },
            diagnostics: {
              retrieved_docs: [],
              retrieved_segment_count: 0,
              best_vector_similarity: 0.1,
              fts_match_count: 0,
              layer1_abstained: true,
              citations_valid: true,
              retry_attempted: false,
            },
          };
        },
      ),
    } as unknown as AnsweringService;

    const evalService = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      mockAnswering,
      new EvalRepository(db.pool),
      cfg,
      {
        sleepFn: async () => undefined,
        embeddingModelId: 'mock-embedding',
        llmModelId: 'mock-llm',
      },
    );

    const detail = await evalService.runEvaluation(undefined, TEST_AUTH_USER.user_id);
    expect(detail.summary.status).toBe('COMPLETED_WITH_ERRORS');
    expect(detail.summary.error_count).toBe(1);

    const r1 = detail.results.find((r) => r.eval_id === 'EVAL-01')!;
    expect(r1.actual_status).toBe('ERROR');
    expect(r1.passed).toBe(false);
    expect(r1.citations_valid).toBe(false);
    expect(r1.recall_at_k).toBeNull(); // Never fabricated on exception
    expect(r1.error_id).toBe('ERR-07');

    const r2 = detail.results.find((r) => r.eval_id === 'EVAL-02')!;
    expect(r2.actual_status).toBe('ABSTAINED');
    expect(r2.passed).toBe(false);
    expect(r2.citations_valid).toBe(false);
    expect(r2.recall_at_k).toBe(1); // Retrieved candidate was incident_report.pdf
    expect(r2.error_id).toBe('ERR-09');

    // 10 of 12 valid citations (EVAL-01 threw, EVAL-02 failed citation gate)
    expect(detail.summary.metrics.citation_validity).toBe(Math.round((10 / 12) * 10000) / 10000);
  });

  it('enforces HTTP 404 (missing case), 400 (not indexed), 409 (busy run), and GET /eval/runs endpoints', async () => {
    const db = createEvalInMemoryPool();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '0', EMBEDDING_DIM: '64' });
    const app = createApp({
      pool: db.pool,
      cfg,
      embedder: new MockEmbeddingProvider(64),
      llm: new MockLlmProvider(),
      testAuthUser: TEST_AUTH_USER,
    });

    // Empty persisted history
    const emptyRuns = await request(app).get('/eval/runs');
    expect(emptyRuns.status).toBe(200);
    expect(emptyRuns.body.runs).toEqual([]);

    // Non-existent / invalid runId -> 404
    const badRunId = await request(app).get('/eval/runs/not-a-uuid');
    expect(badRunId.status).toBe(404);
    expect(badRunId.body.error_id).toBe('ERR-EVAL-NOT-FOUND');

    const missingRun = await request(app).get(`/eval/runs/${crypto.randomUUID()}`);
    expect(missingRun.status).toBe(404);
    expect(missingRun.body.error_id).toBe('ERR-EVAL-NOT-FOUND');

    // Missing Case 042 (no case_id) -> 404 ERR-13
    const noSample = await request(app).post('/eval/run').send({});
    expect(noSample.status).toBe(404);
    expect(noSample.body.error_id).toBe('ERR-13');

    // Explicit unknown case_id -> 404 ERR-13
    const unknownCase = await request(app)
      .post('/eval/run')
      .send({ case_id: crypto.randomUUID() });
    expect(unknownCase.status).toBe(404);
    expect(unknownCase.body.error_id).toBe('ERR-13');

    // Partially indexed Case 042 (only 5 of 6 sample files indexed) -> 400 ERR-10
    const incompleteCaseId = db.seedCase042(SAMPLE_FILENAMES.slice(0, 5));
    const notReady = await request(app)
      .post('/eval/run')
      .send({ case_id: incompleteCaseId });
    expect(notReady.status).toBe(400);
    expect(notReady.body.error_id).toBe('ERR-10');

    // Busy run lock (409 ERR-EVAL-BUSY): seed a complete Case 042 and pause mid-run
    db.cases.clear();
    db.docs.clear();
    const readyCaseId = db.seedCase042(SAMPLE_FILENAMES);

    let releaseFirst!: () => void;
    const gatePromise = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const slowEvalService = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      {
        askWithDiagnostics: async () => {
          await gatePromise;
          return {
            response: {
              turn_id: crypto.randomUUID(),
              status: 'ABSTAINED',
              answer_text: 'Abstained.',
              uncertainty_notes: null,
              citations: [],
              excerpts: [],
            },
            diagnostics: {
              retrieved_docs: [],
              retrieved_segment_count: 0,
              best_vector_similarity: 0.1,
              fts_match_count: 0,
              layer1_abstained: true,
              citations_valid: true,
              retry_attempted: false,
            },
          };
        },
      } as unknown as AnsweringService,
      new EvalRepository(db.pool),
      cfg,
      {
        dataset: CASE_042_EVAL_DATASET.slice(0, 1),
        sleepFn: async () => undefined,
        embeddingModelId: 'mock',
        llmModelId: 'mock',
      },
    );

    const firstRunPromise = slowEvalService.runEvaluation(readyCaseId, TEST_AUTH_USER.user_id);
    // Yield a microtask so firstRunPromise acquires activeCaseIds lock
    await new Promise((r) => setTimeout(r, 10));

    await expect(slowEvalService.runEvaluation(readyCaseId, TEST_AUTH_USER.user_id)).rejects.toMatchObject({
      statusCode: 409,
      errorId: 'ERR-EVAL-BUSY',
    });

    releaseFirst();
    const finished = await firstRunPromise;

    // GET /eval/runs and GET /eval/runs/:runId return persisted run
    const runsRes = await request(app).get('/eval/runs');
    expect(runsRes.status).toBe(200);
    expect(runsRes.body.runs).toHaveLength(1);
    expect(runsRes.body.runs[0].run_id).toBe(finished.run_id);

    const detailRes = await request(app).get(`/eval/runs/${finished.run_id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.run_id).toBe(finished.run_id);
    expect(detailRes.body.results).toHaveLength(1);
  });

  it('cross-instance concurrency: second independent EvalService instance gets 409 ERR-EVAL-BUSY until first releases advisory lock', async () => {
    const db = createEvalInMemoryPool();
    const caseId = db.seedCase042();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '0' });

    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const makeMockAnswering = (waitForGate: boolean) =>
      ({
        askWithDiagnostics: async () => {
          if (waitForGate) await gate;
          return {
            response: {
              turn_id: crypto.randomUUID(),
              status: 'ABSTAINED',
              answer_text: 'Abstained.',
              uncertainty_notes: null,
              citations: [],
              excerpts: [],
            },
            diagnostics: {
              retrieved_docs: [],
              retrieved_segment_count: 0,
              best_vector_similarity: 0.1,
              fts_match_count: 0,
              layer1_abstained: true,
              citations_valid: true,
              retry_attempted: false,
            },
          };
        },
      }) as unknown as AnsweringService;

    // Two completely separate EvalService instances (simulating two Node.js servers)
    const serviceA = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      makeMockAnswering(true),
      new EvalRepository(db.pool),
      cfg,
      {
        dataset: CASE_042_EVAL_DATASET.slice(6, 7),
        sleepFn: async () => undefined,
        embeddingModelId: 'mock',
        llmModelId: 'mock',
      },
    );
    const serviceB = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      makeMockAnswering(false),
      new EvalRepository(db.pool),
      cfg,
      {
        dataset: CASE_042_EVAL_DATASET.slice(6, 7),
        sleepFn: async () => undefined,
        embeddingModelId: 'mock',
        llmModelId: 'mock',
      },
    );

    const runA = serviceA.runEvaluation(caseId, TEST_AUTH_USER.user_id);
    await new Promise((r) => setTimeout(r, 10));

    // Instance B is blocked by PostgreSQL advisory lock with 409 ERR-EVAL-BUSY
    await expect(serviceB.runEvaluation(caseId, TEST_AUTH_USER.user_id)).rejects.toMatchObject({
      statusCode: 409,
      errorId: 'ERR-EVAL-BUSY',
    });

    releaseFirst();
    await runA;

    // Lock was released cleanly -> Instance B can now run
    expect(db.advisoryLocks.size).toBe(0);
    const runB = await serviceB.runEvaluation(caseId, TEST_AUTH_USER.user_id);
    expect(runB.summary.status).toBe('COMPLETED');
    expect(db.evalRuns.size).toBe(2);
  });

  it('lock acquisition DB failure does not bypass concurrency protection (throws 503 ERR-06)', async () => {
    const db = createEvalInMemoryPool();
    const caseId = db.seedCase042();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '0' });

    const failingPool = {
      query: db.pool.query.bind(db.pool),
      connect: async () => {
        throw new Error('Simulated DB connection failure');
      },
    } as unknown as Pool;

    const askSpy = vi.fn();
    const service = new EvalService(
      failingPool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      { askWithDiagnostics: askSpy } as unknown as AnsweringService,
      new EvalRepository(db.pool),
      cfg,
      {
        dataset: CASE_042_EVAL_DATASET.slice(0, 1),
        sleepFn: async () => undefined,
        embeddingModelId: 'mock',
        llmModelId: 'mock',
      },
    );

    await expect(service.runEvaluation(caseId, TEST_AUTH_USER.user_id)).rejects.toMatchObject({
      statusCode: 503,
      errorId: 'ERR-06',
    });
    expect(askSpy).not.toHaveBeenCalled();
  });

  it('persistence failure returns 500 ERR-EVAL-PERSIST (never fake success) and releases advisory lock for subsequent runs', async () => {
    const db = createEvalInMemoryPool();
    const caseId = db.seedCase042();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '0' });

    const evalRepo = new EvalRepository(db.pool);
    const saveSpy = vi
      .spyOn(evalRepo, 'saveRun')
      .mockRejectedValueOnce(new Error('Simulated DB write outage'));

    const mockAnswering = {
      askWithDiagnostics: async () => ({
        response: {
          turn_id: crypto.randomUUID(),
          status: 'ABSTAINED',
          answer_text: 'Abstained.',
          uncertainty_notes: null,
          citations: [],
          excerpts: [],
        },
        diagnostics: {
          retrieved_docs: [],
          retrieved_segment_count: 0,
          best_vector_similarity: 0.1,
          fts_match_count: 0,
          layer1_abstained: true,
          citations_valid: true,
          retry_attempted: false,
        },
      }),
    } as unknown as AnsweringService;

    const service = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      mockAnswering,
      evalRepo,
      cfg,
      {
        dataset: CASE_042_EVAL_DATASET.slice(6, 7),
        sleepFn: async () => undefined,
        embeddingModelId: 'mock',
        llmModelId: 'mock',
      },
    );

    await expect(service.runEvaluation(caseId, TEST_AUTH_USER.user_id)).rejects.toMatchObject({
      statusCode: 500,
      errorId: 'ERR-EVAL-PERSIST',
    });
    expect(db.evalRuns.size).toBe(0);
    expect(db.advisoryLocks.size).toBe(0);

    // Subsequent run succeeds after lock release
    saveSpy.mockRestore();
    const retryRun = await service.runEvaluation(caseId, TEST_AUTH_USER.user_id);
    expect(retryRun.summary.status).toBe('COMPLETED');
    expect(db.evalRuns.size).toBe(1);
  });

  it('marks run status as FAILED with null Recall@K when every benchmark question fails with provider errors', async () => {
    const db = createEvalInMemoryPool();
    const caseId = db.seedCase042();
    const cfg = loadConfig({ NODE_ENV: 'test', EVAL_PACING_MS: '0' });

    const failingAnswering = {
      askWithDiagnostics: async () => {
        const err = new Error('Provider rate limit exceeded') as Error & {
          errorId: string;
          statusCode: number;
        };
        err.errorId = 'ERR-07';
        err.statusCode = 503;
        throw err;
      },
    } as unknown as AnsweringService;

    const service = new EvalService(
      db.pool,
      new CaseRepository(db.pool),
      new DocumentRepository(db.pool),
      failingAnswering,
      new EvalRepository(db.pool),
      cfg,
      {
        dataset: CASE_042_EVAL_DATASET.slice(0, 3),
        sleepFn: async () => undefined,
        embeddingModelId: 'mock',
        llmModelId: 'mock',
      },
    );

    const run = await service.runEvaluation(caseId, TEST_AUTH_USER.user_id);
    expect(run.summary.status).toBe('FAILED');
    expect(run.summary.error_count).toBe(3);
    expect(run.summary.passed_count).toBe(0);
    expect(run.summary.metrics.recall_at_k).toBeNull();
    expect(run.summary.metrics.citation_validity).toBe(0);
    expect(db.advisoryLocks.size).toBe(0);
  });
});
