import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { AnsweringService } from '../answering/service.js';
import type { CaseRecord, CaseRepository } from '../cases/repository.js';
import { SAMPLE_CASE_TITLE, SAMPLE_FILENAMES } from '../cases/sample-loader.js';
import type { AppConfig } from '../config.js';
import type { DocumentRepository } from '../documents/repository.js';
import { CASE_042_EVAL_DATASET, type EvalBenchmarkItem } from './dataset.js';
import {
  computeEvalSummaryMetrics,
  evaluateQuestionResult,
  type EvalQuestionOutcome,
} from './metrics.js';
import type {
  EvalRepository,
  EvalRunDetail,
  EvalRunListItem,
  EvalRunSummary,
} from './repository.js';

function makeEvalError(message: string, statusCode: number, errorId: string): Error {
  const err = new Error(message) as Error & { statusCode: number; errorId: string };
  err.statusCode = statusCode;
  err.errorId = errorId;
  return err;
}

function defaultSleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

export interface EvalServiceOptions {
  dataset?: readonly EvalBenchmarkItem[];
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  embeddingModelId: string;
  llmModelId: string;
}

export class EvalService {
  private readonly activeCaseIds = new Set<string>();
  private readonly dataset: readonly EvalBenchmarkItem[];
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly embeddingModelId: string;
  private readonly llmModelId: string;

  constructor(
    private readonly pool: Pool,
    private readonly caseRepo: CaseRepository,
    private readonly docRepo: DocumentRepository,
    private readonly answering: AnsweringService,
    private readonly evalRepo: EvalRepository,
    private readonly cfg: AppConfig,
    opts: EvalServiceOptions,
  ) {
    this.dataset = opts.dataset ?? CASE_042_EVAL_DATASET;
    this.sleepFn = opts.sleepFn ?? defaultSleep;
    this.nowFn = opts.nowFn ?? Date.now;
    this.embeddingModelId = opts.embeddingModelId;
    this.llmModelId = opts.llmModelId;
  }

  private async resolveTargetCase(requestedCaseId?: string): Promise<CaseRecord> {
    if (requestedCaseId) {
      const found = await this.caseRepo.findById(requestedCaseId);
      if (!found) {
        throw makeEvalError('Case not found.', 404, 'ERR-13');
      }
      return found;
    }

    const cases = await this.caseRepo.list();
    const sampleCase = cases.find((c) => c.title === SAMPLE_CASE_TITLE);
    if (!sampleCase) {
      throw makeEvalError(
        'Sample Case 042 has not been loaded yet. Load it via POST /cases/load-sample first.',
        404,
        'ERR-13',
      );
    }
    return sampleCase;
  }

  private async assertCaseIndexedAndReady(caseId: string): Promise<void> {
    const docs = await this.docRepo.listByCase(caseId);
    const indexedNames = new Set(
      docs.filter((d) => d.status === 'INDEXED').map((d) => d.filename),
    );

    if (indexedNames.size === 0) {
      throw makeEvalError(
        'Case has no indexed documents. Upload and index Case 042 evidence before running evaluation.',
        400,
        'ERR-10',
      );
    }

    const missingSampleFiles = SAMPLE_FILENAMES.filter((name) => !indexedNames.has(name));
    if (missingSampleFiles.length > 0) {
      throw makeEvalError(
        `Required Case 042 evidence files are not yet indexed (${missingSampleFiles.join(', ')}). Wait for indexing to complete before running evaluation.`,
        400,
        'ERR-10',
      );
    }
  }

  private async acquireCrossInstanceLock(caseId: string): Promise<PoolClient> {
    const lockKey = `vericase:eval-run:${caseId}`;
    let lockClient: PoolClient | null = null;
    try {
      lockClient = await this.pool.connect();
      const res = await lockClient.query<{ acquired: boolean }>(
        `SELECT pg_try_advisory_lock(hashtext($1)) AS acquired`,
        [lockKey],
      );
      const acquired = Boolean(res.rows[0]?.acquired);
      if (!acquired) {
        lockClient.release();
        throw makeEvalError(
          'An evaluation run is already in progress for this case. Please wait for it to finish.',
          409,
          'ERR-EVAL-BUSY',
        );
      }
      return lockClient;
    } catch (err) {
      const typed = err as { errorId?: string };
      if (typed.errorId === 'ERR-EVAL-BUSY') {
        throw err;
      }
      if (lockClient) {
        lockClient.release(true);
      }
      // Never silently bypass concurrency protection when lock acquisition fails
      throw makeEvalError(
        'Unable to acquire evaluation lock right now. Please try again.',
        503,
        'ERR-06',
      );
    }
  }

  private async releaseCrossInstanceLock(lockClient: PoolClient, caseId: string): Promise<void> {
    const lockKey = `vericase:eval-run:${caseId}`;
    try {
      await lockClient.query(`SELECT pg_advisory_unlock(hashtext($1))`, [lockKey]);
      lockClient.release();
    } catch {
      // Destroy connection so PostgreSQL automatically releases the session lock
      lockClient.release(true);
    }
  }

  async runEvaluation(requestedCaseId?: string): Promise<EvalRunDetail> {
    const targetCase = await this.resolveTargetCase(requestedCaseId);
    const caseId = targetCase.case_id;

    await this.assertCaseIndexedAndReady(caseId);

    if (this.activeCaseIds.has(caseId)) {
      throw makeEvalError(
        'An evaluation run is already in progress for this case. Please wait for it to finish.',
        409,
        'ERR-EVAL-BUSY',
      );
    }

    // Reserve in-process before awaiting DB advisory lock to prevent local race
    this.activeCaseIds.add(caseId);
    let lockClient: PoolClient;
    try {
      lockClient = await this.acquireCrossInstanceLock(caseId);
    } catch (err) {
      this.activeCaseIds.delete(caseId);
      throw err;
    }

    const runId = crypto.randomUUID();
    const startedMs = this.nowFn();
    const startedAt = new Date(startedMs).toISOString();
    const pacingMs = this.cfg.evalPacingMs;

    try {
      const outcomes: EvalQuestionOutcome[] = [];

      for (let i = 0; i < this.dataset.length; i += 1) {
        if (i > 0 && pacingMs > 0) {
          await this.sleepFn(pacingMs);
        }

        const item = this.dataset[i];
        const qStart = this.nowFn();

        try {
          const { response, diagnostics } = await this.answering.askWithDiagnostics(
            caseId,
            item.question,
          );
          const latencyMs = Math.max(0, this.nowFn() - qStart);

          const outcome = evaluateQuestionResult({
            item,
            actualStatus: response.status,
            answerText: response.answer_text,
            uncertaintyNotes: response.uncertainty_notes,
            citedDocs: response.citations.map((c) => c.filename),
            citedExcerptContents: response.excerpts.map((e) => e.content),
            retrievedDocs: diagnostics.retrieved_docs,
            citationsValid: diagnostics.citations_valid,
            citationCount: response.citations.length,
            latencyMs,
            errorId: diagnostics.citations_valid ? null : 'ERR-09',
            errorMessage: diagnostics.citations_valid
              ? null
              : 'Citation validation failed after silent retry.',
          });
          outcomes.push(outcome);
        } catch (err) {
          const latencyMs = Math.max(0, this.nowFn() - qStart);
          const typed = err as { errorId?: string; message?: string };
          const safeErrorId = typed.errorId ?? 'ERR-INTERNAL';
          const safeErrorMessage =
            typed.errorId && typed.message
              ? typed.message
              : 'Evaluation query failed due to an unexpected server error.';

          // Never fabricate metrics or retrieval diagnostics when a query fails
          const outcome = evaluateQuestionResult({
            item,
            actualStatus: 'ERROR',
            answerText: null,
            uncertaintyNotes: null,
            citedDocs: [],
            citedExcerptContents: [],
            retrievedDocs: null,
            citationsValid: false,
            citationCount: 0,
            latencyMs,
            errorId: safeErrorId,
            errorMessage: safeErrorMessage,
          });
          outcomes.push(outcome);
        }
      }

      const completedMs = this.nowFn();
      const completedAt = new Date(completedMs).toISOString();
      const metrics = computeEvalSummaryMetrics(outcomes);
      const passedCount = outcomes.filter((o) => o.passed).length;
      const errorCount = outcomes.filter((o) => o.actual_status === 'ERROR').length;

      let runStatus: EvalRunSummary['status'];
      if (outcomes.length < this.dataset.length) {
        runStatus = 'INCOMPLETE';
      } else if (outcomes.length > 0 && errorCount === outcomes.length) {
        runStatus = 'FAILED';
      } else if (errorCount > 0) {
        runStatus = 'COMPLETED_WITH_ERRORS';
      } else {
        runStatus = 'COMPLETED';
      }

      const summary: EvalRunSummary = {
        run_id: runId,
        case_id: caseId,
        case_title: targetCase.title,
        status: runStatus,
        started_at: startedAt,
        completed_at: completedAt,
        duration_ms: Math.max(0, Math.round(completedMs - startedMs)),
        pacing_ms: pacingMs,
        total_questions: outcomes.length,
        passed_count: passedCount,
        failed_count: outcomes.length - passedCount,
        error_count: errorCount,
        metrics,
        models: {
          embedding_model: this.embeddingModelId,
          llm_model: this.llmModelId,
        },
      };

      try {
        return await this.evalRepo.saveRun(runId, summary, outcomes);
      } catch {
        throw makeEvalError(
          'Evaluation finished but failed to persist results to the database.',
          500,
          'ERR-EVAL-PERSIST',
        );
      }
    } finally {
      this.activeCaseIds.delete(caseId);
      await this.releaseCrossInstanceLock(lockClient, caseId);
    }
  }

  async listRuns(limit = 20): Promise<EvalRunListItem[]> {
    return this.evalRepo.listRuns(limit);
  }

  async getRun(runId: string): Promise<EvalRunDetail | null> {
    return this.evalRepo.getRunById(runId);
  }
}
