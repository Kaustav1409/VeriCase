import crypto from 'node:crypto';
import type { DbExecutor } from '../db/pool.js';

export interface CaseRecord {
  case_id: string;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
  document_count?: number;
  indexed_count?: number;
}

export class CaseRepository {
  constructor(private readonly db: DbExecutor) {}

  async create(title: string, description = ''): Promise<CaseRecord> {
    const caseId = crypto.randomUUID();
    const res = await this.db.query<CaseRecord>(
      `INSERT INTO cases (case_id, title, description)
       VALUES ($1, $2, $3)
       RETURNING case_id, title, description, created_at, updated_at`,
      [caseId, title.trim(), description.trim()],
    );
    return res.rows[0];
  }

  async list(): Promise<CaseRecord[]> {
    const res = await this.db.query<CaseRecord>(
      `SELECT c.case_id, c.title, c.description, c.created_at, c.updated_at,
              COUNT(d.document_id)::int AS document_count,
              COUNT(d.document_id) FILTER (WHERE d.status = 'INDEXED')::int AS indexed_count
       FROM cases c
       LEFT JOIN documents d ON d.case_id = c.case_id
       GROUP BY c.case_id
       ORDER BY c.created_at DESC`,
    );
    return res.rows;
  }

  async findById(caseId: string): Promise<CaseRecord | null> {
    const res = await this.db.query<CaseRecord>(
      `SELECT c.case_id, c.title, c.description, c.created_at, c.updated_at,
              COUNT(d.document_id)::int AS document_count,
              COUNT(d.document_id) FILTER (WHERE d.status = 'INDEXED')::int AS indexed_count
       FROM cases c
       LEFT JOIN documents d ON d.case_id = c.case_id
       WHERE c.case_id = $1
       GROUP BY c.case_id`,
      [caseId],
    );
    return res.rows[0] ?? null;
  }

  async delete(caseId: string): Promise<boolean> {
    const res = await this.db.query(
      `DELETE FROM cases WHERE case_id = $1`,
      [caseId],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
