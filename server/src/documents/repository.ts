import crypto from 'node:crypto';
import type { DbExecutor } from '../db/pool.js';

export type DocumentStatus = 'QUEUED' | 'EXTRACTING' | 'INDEXING' | 'INDEXED' | 'FAILED';

export interface DocumentRecord {
  document_id: string;
  case_id: string;
  filename: string;
  stored_name: string;
  mime_type: string;
  size_bytes: number;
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
}

export class DocumentRepository {
  constructor(private readonly db: DbExecutor) {}

  async create(input: CreateDocumentInput): Promise<DocumentRecord> {
    const documentId = crypto.randomUUID();
    const res = await this.db.query<DocumentRecord>(
      `INSERT INTO documents (document_id, case_id, filename, stored_name, mime_type, size_bytes, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'QUEUED')
       RETURNING *`,
      [
        documentId,
        input.caseId,
        input.filename,
        input.storedName,
        input.mimeType,
        input.sizeBytes,
      ],
    );
    return res.rows[0];
  }

  async listByCase(caseId: string): Promise<DocumentRecord[]> {
    const res = await this.db.query<DocumentRecord>(
      `SELECT * FROM documents
       WHERE case_id = $1
       ORDER BY uploaded_at DESC`,
      [caseId],
    );
    return res.rows;
  }

  async findById(caseId: string, documentId: string): Promise<DocumentRecord | null> {
    const res = await this.db.query<DocumentRecord>(
      `SELECT * FROM documents
       WHERE case_id = $1 AND document_id = $2`,
      [caseId, documentId],
    );
    return res.rows[0] ?? null;
  }

  async countIndexed(caseId: string): Promise<number> {
    const res = await this.db.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM documents
       WHERE case_id = $1 AND status = 'INDEXED'`,
      [caseId],
    );
    return res.rows[0]?.count ?? 0;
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

  async delete(caseId: string, documentId: string): Promise<boolean> {
    const res = await this.db.query(
      `DELETE FROM documents WHERE case_id = $1 AND document_id = $2`,
      [caseId, documentId],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
