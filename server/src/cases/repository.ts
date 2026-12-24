import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { withTransaction, type DbExecutor } from '../db/pool.js';

export interface CaseRecord {
  case_id: string;
  owner_user_id?: string | null;
  title: string;
  description: string;
  created_at: string;
  updated_at: string;
  document_count?: number;
  indexed_count?: number;
}

export class CaseRepository {
  constructor(private readonly db: DbExecutor) {}

  private assertOwnerUserId(ownerUserId: string): string {
    const trimmed = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (!trimmed) {
      throw new Error('Owner user identity is required for case repository operations.');
    }
    return trimmed;
  }

  async createOwned(ownerUserId: string, title: string, description = ''): Promise<CaseRecord> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const caseId = crypto.randomUUID();
    const res = await this.db.query<CaseRecord>(
      `INSERT INTO cases (case_id, title, description, owner_user_id)
       VALUES ($1, $2, $3, $4)
       RETURNING case_id, owner_user_id, title, description, created_at, updated_at`,
      [caseId, title.trim(), description.trim(), owner],
    );
    return res.rows[0];
  }

  async listByOwner(ownerUserId: string): Promise<CaseRecord[]> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<CaseRecord>(
      `SELECT c.case_id, c.owner_user_id, c.title, c.description, c.created_at, c.updated_at,
              COUNT(d.document_id)::int AS document_count,
              COUNT(d.document_id) FILTER (WHERE d.status = 'INDEXED')::int AS indexed_count
       FROM cases c
       LEFT JOIN documents d ON d.case_id = c.case_id
       WHERE c.owner_user_id = $1
       GROUP BY c.case_id
       ORDER BY c.created_at DESC`,
      [owner],
    );
    return res.rows;
  }

  async findOwnedById(caseId: string, ownerUserId: string): Promise<CaseRecord | null> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<CaseRecord>(
      `SELECT c.case_id, c.owner_user_id, c.title, c.description, c.created_at, c.updated_at,
              COUNT(d.document_id)::int AS document_count,
              COUNT(d.document_id) FILTER (WHERE d.status = 'INDEXED')::int AS indexed_count
       FROM cases c
       LEFT JOIN documents d ON d.case_id = c.case_id
       WHERE c.case_id = $1 AND c.owner_user_id = $2
       GROUP BY c.case_id`,
      [caseId, owner],
    );
    return res.rows[0] ?? null;
  }

  async updateOwned(
    caseId: string,
    ownerUserId: string,
    fields: { title?: string; description?: string },
  ): Promise<CaseRecord | null> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<CaseRecord>(
      `UPDATE cases
       SET title = COALESCE($2::varchar, title),
           description = COALESCE($3::text, description),
           updated_at = NOW()
       WHERE case_id = $1 AND owner_user_id = $4
       RETURNING case_id, owner_user_id, title, description, created_at, updated_at`,
      [
        caseId,
        fields.title !== undefined ? fields.title.trim() : null,
        fields.description !== undefined ? fields.description.trim() : null,
        owner,
      ],
    );
    return res.rows[0] ?? null;
  }

  async deleteOwned(caseId: string, ownerUserId: string): Promise<boolean> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query(
      `DELETE FROM cases WHERE case_id = $1 AND owner_user_id = $2`,
      [caseId, owner],
    );
    return (res.rowCount ?? 0) > 0;
  }

  /**
   * Owner-scoped atomic case deletion: verifies ownership under the per-case advisory lock
   * BEFORE reading stored filenames or deleting the case, eliminating TOCTOU races and
   * ensuring unauthorized callers can never trigger storage cleanup.
   */
  async deleteOwnedWithStoredNames(
    pool: Pool,
    caseId: string,
    ownerUserId: string,
  ): Promise<{ deleted: boolean; storedNames: string[] }> {
    const owner = this.assertOwnerUserId(ownerUserId);
    return withTransaction(pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [caseId]);

      const ownerCheck = await client.query<{ case_id: string }>(
        `SELECT case_id FROM cases WHERE case_id = $1 AND owner_user_id = $2`,
        [caseId, owner],
      );
      if (ownerCheck.rows.length === 0) {
        return { deleted: false, storedNames: [] };
      }

      const docsRes = await client.query<{ stored_name: string }>(
        `SELECT stored_name FROM documents
         WHERE case_id = $1`,
        [caseId],
      );

      const delRes = await client.query(
        `DELETE FROM cases WHERE case_id = $1 AND owner_user_id = $2`,
        [caseId, owner],
      );

      if ((delRes.rowCount ?? 0) === 0) {
        return { deleted: false, storedNames: [] };
      }

      return {
        deleted: true,
        storedNames: docsRes.rows.map((r) => r.stored_name),
      };
    });
  }
}
