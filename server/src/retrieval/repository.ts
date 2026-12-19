import { toPgVector, type DbExecutor } from '../db/pool.js';
import type { FtsCandidate, VectorCandidate } from './hybrid.js';

export type RetrievedSegment = VectorCandidate;

export class RetrievalRepository {
  constructor(private readonly db: DbExecutor) {}

  /**
   * Case-scoped vector cosine similarity search.
   * Always filters by s.case_id = $1 and only includes INDEXED documents.
   */
  async searchByVector(
    caseId: string,
    queryVector: number[],
    limit: number,
  ): Promise<VectorCandidate[]> {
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
       WHERE s.case_id = $1
         AND d.status = 'INDEXED'
       ORDER BY s.embedding <=> $2::vector ASC
       LIMIT $3`,
      [caseId, toPgVector(queryVector), limit],
    );
    return res.rows;
  }

  /**
   * Case-scoped PostgreSQL full-text search using the 'simple' config + GIN index.
   * Parameterized websearch_to_tsquery prevents syntax errors or SQL injection.
   */
  async searchByFullText(
    caseId: string,
    ftsQuery: string,
    limit: number,
  ): Promise<FtsCandidate[]> {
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
       CROSS JOIN q
       WHERE s.case_id = $1
         AND d.status = 'INDEXED'
         AND q.query <> ''::tsquery
         AND s.tsv @@ q.query
       ORDER BY fts_rank DESC, s.chunk_index ASC
       LIMIT $3`,
      [caseId, trimmed, limit],
    );
    return res.rows;
  }
}
