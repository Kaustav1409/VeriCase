import type { Pool } from 'pg';
import { withTransaction } from '../db/pool.js';
import type { EvalQuestionOutcome, EvalSummaryMetrics } from './metrics.js';

export interface EvalRunSummary {
  run_id: string;
  case_id: string;
  case_title: string;
  status: 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED' | 'INCOMPLETE';
  started_at: string;
  completed_at: string;
  duration_ms: number;
  pacing_ms: number;
  total_questions: number;
  passed_count: number;
  failed_count: number;
  error_count: number;
  metrics: EvalSummaryMetrics;
  models: {
    embedding_model: string;
    llm_model: string;
  };
}

export interface EvalRunListItem {
  run_id: string;
  created_at: string;
  summary: EvalRunSummary;
}

export interface EvalRunDetail extends EvalRunListItem {
  results: EvalQuestionOutcome[];
}

interface EvalRunRow {
  run_id: string;
  created_at: string;
  summary_json: EvalRunSummary | string;
}

interface EvalResultRow {
  eval_id: string;
  expected_status: string;
  actual_status: string;
  passed: boolean;
  details_json: EvalQuestionOutcome | string;
}

function parseJsonColumn<T>(raw: T | string): T {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as T;
  }
  return raw;
}

export class EvalRepository {
  constructor(private readonly pool: Pool) {}

  private assertOwnerUserId(ownerUserId: string): string {
    const trimmed = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (!trimmed) {
      throw new Error('Owner user identity is required for evaluation repository operations.');
    }
    return trimmed;
  }

  async saveRun(
    runId: string,
    summary: EvalRunSummary,
    results: readonly EvalQuestionOutcome[],
    ownerUserId: string,
  ): Promise<EvalRunDetail> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const createdAt = await withTransaction(this.pool, async (client) => {
      const runRes = await client.query<{ created_at: string }>(
        `INSERT INTO eval_runs (run_id, summary_json, owner_user_id)
         VALUES ($1, $2::jsonb, $3)
         RETURNING created_at`,
        [runId, JSON.stringify(summary), owner],
      );

      for (const r of results) {
        await client.query(
          `INSERT INTO eval_results (
             run_id, eval_id, expected_status, actual_status, passed, details_json
           )
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
          [
            runId,
            r.eval_id,
            r.expected_status,
            r.actual_status,
            r.passed,
            JSON.stringify(r),
          ],
        );
      }

      return runRes.rows[0]?.created_at ?? summary.completed_at;
    });

    return {
      run_id: runId,
      created_at: createdAt,
      summary,
      results: [...results],
    };
  }

  async listRunsByOwner(ownerUserId: string, limit = 20): Promise<EvalRunListItem[]> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const res = await this.pool.query<EvalRunRow>(
      `SELECT run_id, created_at, summary_json
       FROM eval_runs
       WHERE owner_user_id = $1
       ORDER BY created_at DESC, run_id DESC
       LIMIT $2`,
      [owner, safeLimit],
    );

    return res.rows.map((row) => ({
      run_id: row.run_id,
      created_at: row.created_at,
      summary: parseJsonColumn<EvalRunSummary>(row.summary_json),
    }));
  }

  async getOwnedRunById(runId: string, ownerUserId: string): Promise<EvalRunDetail | null> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const runRes = await this.pool.query<EvalRunRow>(
      `SELECT run_id, created_at, summary_json
       FROM eval_runs
       WHERE run_id = $1 AND owner_user_id = $2`,
      [runId, owner],
    );
    const runRow = runRes.rows[0];
    if (!runRow) {
      return null;
    }

    const resultsRes = await this.pool.query<EvalResultRow>(
      `SELECT eval_id, expected_status, actual_status, passed, details_json
       FROM eval_results
       WHERE run_id = $1
       ORDER BY eval_id ASC`,
      [runId],
    );

    return {
      run_id: runRow.run_id,
      created_at: runRow.created_at,
      summary: parseJsonColumn<EvalRunSummary>(runRow.summary_json),
      results: resultsRes.rows.map((row) => parseJsonColumn<EvalQuestionOutcome>(row.details_json)),
    };
  }
}
