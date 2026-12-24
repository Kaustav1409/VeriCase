import { toPgVector, type DbExecutor } from '../db/pool.js';
import type { FtsCandidate, VectorCandidate } from './hybrid.js';

export type RetrievedSegment = VectorCandidate;

export class RetrievalRepository {
  constructor(private readonly db: DbExecutor) {}

  private assertOwnerUserId(ownerUserId: string): string {
    const trimmed = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (!trimmed) {
      throw new Error('Owner user identity is required for evidence retrieval.');
    }
    return trimmed;
  }

  /**
   * Case- and owner-scoped vector cosine similarity search.
   * Always joins `cases` and filters by `s.case_id = $1 AND c.owner_user_id = $4 AND d.status = 'INDEXED'`.
   * Fails closed if ownerUserId is missing.
   */
  async searchByVector(
    caseId: string,
    queryVector: number[],
    limit: number,
    ownerUserId: string,
  ): Promise<VectorCandidate[]> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const res = await this.db.query<VectorCandidate>(
      `SELECT
         s.segment_id,
         s.case_id,
         s.document_id,
         d.filename,
         s.chunk_index,
         s.content,
         s.page_number,
         s.line_start,
         s.line_end,
         s.char_start,
         s.char_end,
         (1 - (s.embedding <=> $2::vector))::float AS similarity
       FROM segments s
       INNER JOIN documents d
         ON d.document_id = s.document_id AND d.case_id = s.case_id
       INNER JOIN cases c
         ON c.case_id = s.case_id
       WHERE s.case_id = $1
         AND c.owner_user_id = $4
         AND d.status = 'INDEXED'
       ORDER BY s.embedding <=> $2::vector ASC
       LIMIT $3`,
      [caseId, toPgVector(queryVector), limit, owner],
    );
    return res.rows;
  }

  /**
   * Case- and owner-scoped PostgreSQL full-text search using the 'simple' config + GIN index.
   * Always joins `cases` and filters by `s.case_id = $1 AND c.owner_user_id = $4 AND d.status = 'INDEXED'`.
   * Fails closed if ownerUserId is missing.
   */
  async searchByFullText(
    caseId: string,
    ftsQuery: string,
    limit: number,
    ownerUserId: string,
  ): Promise<FtsCandidate[]> {
    const owner = this.assertOwnerUserId(ownerUserId);
    const trimmed = ftsQuery.trim();
    if (!trimmed) return [];

    const res = await this.db.query<FtsCandidate>(
      `WITH q AS (
         SELECT websearch_to_tsquery('simple', $2) AS query
       )
       SELECT
         s.segment_id,
         s.case_id,
         s.document_id,
         d.filename,
         s.chunk_index,
         s.content,
         s.page_number,
         s.line_start,
         s.line_end,
         s.char_start,
         s.char_end,
         ts_rank(s.tsv, q.query)::float AS fts_rank
       FROM segments s
       INNER JOIN documents d
         ON d.document_id = s.document_id AND d.case_id = s.case_id
       INNER JOIN cases c
         ON c.case_id = s.case_id
       CROSS JOIN q
       WHERE s.case_id = $1
         AND c.owner_user_id = $4
         AND d.status = 'INDEXED'
         AND q.query <> ''::tsquery
         AND s.tsv @@ q.query
       ORDER BY fts_rank DESC, s.chunk_index ASC
       LIMIT $3`,
      [caseId, trimmed, limit, owner],
    );
    return res.rows;
  }
}
