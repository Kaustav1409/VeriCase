import { toPgVector, type DbExecutor } from '../db/pool.js';

export interface RetrievedSegment {
  segment_id: string;
  case_id: string;
  document_id: string;
  filename: string;
  chunk_index: number;
  content: string;
  page_number: number | null;
  line_start: number | null;
  line_end: number | null;
  char_start: number;
  char_end: number;
  similarity: number;
}

export class RetrievalRepository {
  constructor(private readonly db: DbExecutor) {}

  /**
   * Case-scoped vector cosine similarity search.
   * Always filters by s.case_id = $1 and only includes INDEXED documents.
   */
  async searchByVector(
    caseId: string,
    queryVector: number[],
    topK: number,
  ): Promise<RetrievedSegment[]> {
    const res = await this.db.query<RetrievedSegment>(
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
      [caseId, toPgVector(queryVector), topK],
    );
    return res.rows;
  }
}
