import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import { toPgVector, withTransaction } from '../db/pool.js';
import type { DocumentRepository } from '../documents/repository.js';
import type { EmbeddingProvider } from '../embedding-adapter/types.js';
import { chunkPlainText } from './chunker.js';

export interface IngestTextInput {
  caseId: string;
  documentId: string;
  filePath: string;
  filename: string;
}

export class IngestionService {
  constructor(
    private readonly pool: Pool,
    private readonly docRepo: DocumentRepository,
    private readonly embedder: EmbeddingProvider,
    private readonly cfg: AppConfig,
  ) {}

  async ingestTextDocument(input: IngestTextInput): Promise<{ segmentCount: number }> {
    const { caseId, documentId, filePath } = input;
    try {
      await this.docRepo.updateStatus(caseId, documentId, 'EXTRACTING');
      const rawText = await fs.readFile(filePath, 'utf8');
      const trimmedLen = rawText.replace(/\s+/g, '').length;
      if (trimmedLen < 10) {
        await this.docRepo.updateStatus(caseId, documentId, 'FAILED', {
          errorMessage: 'File contains insufficient extractable text.',
        });
        return { segmentCount: 0 };
      }

      const chunks = chunkPlainText(rawText, {
        maxTokens: this.cfg.logChunkMaxTokens,
        overlapRatio: this.cfg.chunkOverlapRatio,
      });

      if (chunks.length === 0) {
        await this.docRepo.updateStatus(caseId, documentId, 'FAILED', {
          errorMessage: 'No non-empty segments produced during chunking.',
        });
        return { segmentCount: 0 };
      }

      await this.docRepo.updateStatus(caseId, documentId, 'INDEXING');
      const vectors = await this.embedder.embedDocuments(chunks.map((c) => c.content));

      // Atomic commit: insert all segments + mark document INDEXED in one transaction
      await withTransaction(this.pool, async (client) => {
        await client.query(
          `DELETE FROM segments WHERE case_id = $1 AND document_id = $2`,
          [caseId, documentId],
        );

        for (let i = 0; i < chunks.length; i += 1) {
          const ch = chunks[i];
          const segId = crypto.randomUUID();
          await client.query(
            `INSERT INTO segments (
               segment_id, case_id, document_id, chunk_index, content,
               page_number, line_start, line_end, char_start, char_end,
               embedding, embedding_model_id, tsv
             )
             VALUES (
               $1, $2, $3, $4, $5::text,
               $6, $7, $8, $9, $10,
               $11::vector, $12, to_tsvector('simple', $5::text)
             )`,
            [
              segId,
              caseId,
              documentId,
              ch.chunkIndex,
              ch.content,
              ch.pageNumber,
              ch.lineStart,
              ch.lineEnd,
              ch.charStart,
              ch.charEnd,
              toPgVector(vectors[i]),
              this.embedder.modelId,
            ],
          );
        }

        await client.query(
          `UPDATE documents
           SET status = 'INDEXED',
               error_message = NULL,
               segment_count = $3,
               indexed_at = NOW()
           WHERE case_id = $1 AND document_id = $2`,
          [caseId, documentId, chunks.length],
        );
      });

      return { segmentCount: chunks.length };
    } catch (err) {
      const safeReason =
        err instanceof Error && err.message
          ? 'Document processing failed due to an internal or provider error.'
          : 'Document processing failed.';
      await this.docRepo.updateStatus(caseId, documentId, 'FAILED', {
        errorMessage: safeReason,
      });
      throw err;
    }
  }
}
