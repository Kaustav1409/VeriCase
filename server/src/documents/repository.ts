import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { withTransaction, type DbExecutor } from '../db/pool.js';

export type DocumentStatus = 'QUEUED' | 'EXTRACTING' | 'INDEXING' | 'INDEXED' | 'FAILED';

export interface DocumentRecord {
  document_id: string;
  case_id: string;
  filename: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
  content_sha256?: string | null;
  storage_provider?: string;
  status: DocumentStatus;
  error_message: string | null;
  page_count: number | null;
  segment_count: number;
  uploaded_at: string;
  indexed_at: string | null;
}

export interface CreateDocumentInput {
  caseId: string;
  filename: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  contentSha256?: string | null;
  storageProvider?: string;
}

export type QuotaCreateResult =
  | { ok: true; document: DocumentRecord }
  | { ok: false; currentBytes: number; maxBytes: number };

export class DocumentRepository {
  constructor(private readonly db: DbExecutor) {}

  private assertOwnerUserId(ownerUserId: string): string {
    const trimmed = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (!trimmed) {
      throw new Error('Owner user identity is required for document repository operations.');
    }
    return trimmed;
  }

  /**
   * Race-safe per-case storage quota enforcement (PRD FR-03: 50 MB per case).
   * Acquires a transaction-scoped advisory lock per case_id so concurrent uploads
   * cannot race past the quota, sums all non-deleted documents (including FAILED
   * documents whose files remain stored), and inserts the QUEUED row atomically.
   */
  async createWithinCaseQuota(
    pool: Pool,
    input: CreateDocumentInput,
    maxCaseSizeBytes: number,
  ): Promise<QuotaCreateResult> {
    return withTransaction(pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [input.caseId]);

      const sumRes = await client.query<{ total_bytes: string | number }>(
        `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes
         FROM documents
         WHERE case_id = $1`,
        [input.caseId],
      );
      const currentBytes = Number(sumRes.rows[0]?.total_bytes ?? 0);

      if (currentBytes + input.sizeBytes > maxCaseSizeBytes) {
        return { ok: false, currentBytes, maxBytes: maxCaseSizeBytes };
      }

      const documentId = crypto.randomUUID();
      const insRes = await client.query<DocumentRecord>(
        `INSERT INTO documents (document_id, case_id, filename, stored_name, mime_type, size_bytes, content_sha256, storage_provider, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'QUEUED')
         RETURNING *`,
        [
          documentId,
          input.caseId,
          input.filename,
          input.storedName,
          input.mimeType,
          input.sizeBytes,
          input.contentSha256 ?? null,
          input.storageProvider ?? 'local',
        ],
      );
      return { ok: true, document: insRes.rows[0] };
    });
  }

  async listOwnedByCase(caseId: string, ownerUserId: string): Promise<DocumentRecord[]> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<DocumentRecord>(
      `SELECT d.*
       FROM documents d
       INNER JOIN cases c ON c.case_id = d.case_id
       WHERE d.case_id = $1 AND c.owner_user_id = $2
       ORDER BY d.uploaded_at DESC`,
      [caseId, owner],
    );
    return res.rows;
  }

  async findOwnedById(
    caseId: string,
    documentId: string,
    ownerUserId: string,
  ): Promise<DocumentRecord | null> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<DocumentRecord>(
      `SELECT d.*
       FROM documents d
       INNER JOIN cases c ON c.case_id = d.case_id
       WHERE d.case_id = $1 AND d.document_id = $2 AND c.owner_user_id = $3`,
      [caseId, documentId, owner],
    );
    return res.rows[0] ?? null;
  }

  async updateStatus(
    caseId: string,
    documentId: string,
    status: DocumentStatus,
    extra: { errorMessage?: string | null; segmentCount?: number; pageCount?: number | null } = {},
  ): Promise<void> {
    await this.db.query(
      `UPDATE documents
       SET status = $3::varchar,
           error_message = COALESCE($4::text, error_message),
           segment_count = COALESCE($5::int, segment_count),
           page_count = COALESCE($6::int, page_count),
           indexed_at = CASE WHEN $3::varchar = 'INDEXED' THEN NOW() ELSE indexed_at END
       WHERE case_id = $1 AND document_id = $2`,
      [
        caseId,
        documentId,
        status,
        extra.errorMessage !== undefined ? extra.errorMessage : null,
        extra.segmentCount !== undefined ? extra.segmentCount : null,
        extra.pageCount !== undefined ? extra.pageCount : null,
      ],
    );
  }

  /**
   * Atomically transitions a FAILED document back to QUEUED and clears error_message.
   * Returns null if the document does not exist in `caseId` or is not in FAILED status.
   */
  async resetForRetry(caseId: string, documentId: string): Promise<DocumentRecord | null> {
    const res = await this.db.query<DocumentRecord>(
      `UPDATE documents
       SET status = 'QUEUED',
           error_message = NULL
       WHERE case_id = $1
         AND document_id = $2
         AND status = 'FAILED'
       RETURNING *`,
      [caseId, documentId],
    );
    return res.rows[0] ?? null;
  }

  /**
   * Startup recovery helper: marks in-flight EXTRACTING/INDEXING jobs as FAILED
   * (interrupted by server restart) and returns remaining QUEUED documents to re-enqueue.
   */
  async recoverInterruptedDocuments(): Promise<{
    markedFailedCount: number;
    queuedDocuments: DocumentRecord[];
  }> {
    const failedRes = await this.db.query(
      `UPDATE documents
       SET status = 'FAILED',
           error_message = 'Processing interrupted by server restart. Please retry.'
       WHERE status IN ('EXTRACTING', 'INDEXING')`,
    );

    const queuedRes = await this.db.query<DocumentRecord>(
      `SELECT * FROM documents
       WHERE status = 'QUEUED'
       ORDER BY uploaded_at ASC`,
    );

    return {
      markedFailedCount: failedRes.rowCount ?? 0,
      queuedDocuments: queuedRes.rows,
    };
  }

  /**
   * Atomic owner-scoped document deletion (eliminates TOCTOU between ownership check and delete).
   * Verifies `cases.owner_user_id = $3` in the same SQL statement that deletes the document.
   */
  async deleteOwnedAndReturn(
    caseId: string,
    documentId: string,
    ownerUserId: string,
  ): Promise<{ stored_name: string } | null> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<{ stored_name: string }>(
      `DELETE FROM documents d
       USING cases c
       WHERE d.case_id = c.case_id
         AND d.case_id = $1
         AND d.document_id = $2
         AND c.owner_user_id = $3
       RETURNING d.stored_name`,
      [caseId, documentId, owner],
    );
    return res.rows[0] ?? null;
  }
}
