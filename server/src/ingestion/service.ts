import crypto from 'node:crypto';
import type { Pool } from 'pg';
import type { AppConfig } from '../config.js';
import { toPgVector, withTransaction } from '../db/pool.js';
import type { DocumentRepository } from '../documents/repository.js';
import type { EmbeddingProvider } from '../embedding-adapter/types.js';
import { chunkMarkdown, chunkPdfPages, chunkPlainText, type TextChunk } from './chunker.js';
import { extractDocumentFromFile, ExtractionError } from './extractors.js';

export interface IngestDocumentInput {
  caseId: string;
  documentId: string;
  filePath: string;
  filename: string;
}

export type IngestTextInput = IngestDocumentInput;

function sleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

export class IngestionService {
  constructor(
    private readonly pool: Pool,
    private readonly docRepo: DocumentRepository,
    private readonly embedder: EmbeddingProvider,
    private readonly cfg: AppConfig,
    private readonly backoffBaseMs = 250,
  ) {}

  async ingestTextDocument(input: IngestDocumentInput): Promise<{ segmentCount: number; pageCount: number | null }> {
    return this.ingestDocument(input);
  }

  async ingestDocument(
    input: IngestDocumentInput,
  ): Promise<{ segmentCount: number; pageCount: number | null }> {
    const { caseId, documentId, filePath, filename } = input;
    try {
      await this.docRepo.updateStatus(caseId, documentId, 'EXTRACTING');

      const extracted = await extractDocumentFromFile(filePath, filename, this.cfg.aiTimeoutMs);

      let chunks: TextChunk[];
      let pageCount: number | null = null;

      if (extracted.kind === 'pdf') {
        pageCount = extracted.pageCount;
        chunks = chunkPdfPages(extracted.pages, {
          maxTokens: this.cfg.chunkMaxTokens,
          overlapRatio: this.cfg.chunkOverlapRatio,
        });
      } else if (extracted.kind === 'markdown') {
        chunks = chunkMarkdown(extracted.text, {
          maxTokens: this.cfg.chunkMaxTokens,
          overlapRatio: this.cfg.chunkOverlapRatio,
        });
      } else {
        chunks = chunkPlainText(extracted.text, {
          maxTokens: this.cfg.logChunkMaxTokens,
          overlapRatio: this.cfg.chunkOverlapRatio,
        });
      }

      if (chunks.length === 0) {
        await this.docRepo.updateStatus(caseId, documentId, 'FAILED', {
          errorMessage: 'No non-empty segments produced during chunking.',
        });
        return { segmentCount: 0, pageCount };
      }

      await this.docRepo.updateStatus(caseId, documentId, 'INDEXING');
      const vectors = await this.embedWithRetries(chunks.map((c) => c.content));

      // Atomic commit: clear stale segments, insert new segments, and mark INDEXED in one TX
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
               page_count = $4,
               indexed_at = NOW()
           WHERE case_id = $1 AND document_id = $2`,
          [caseId, documentId, chunks.length, pageCount],
        );
      });

      return { segmentCount: chunks.length, pageCount };
    } catch (err) {
      const safeReason =
        err instanceof ExtractionError
          ? err.message
          : 'Indexing failed due to a temporary service issue.';

      await this.docRepo.updateStatus(caseId, documentId, 'FAILED', {
        errorMessage: safeReason,
      });

      console.error(
        JSON.stringify({
          level: 'error',
          error_id: err instanceof ExtractionError ? err.errorId : 'ERR-05',
          case_id: caseId,
          document_id: documentId,
        }),
      );
      return { segmentCount: 0, pageCount: null };
    }
  }

  private async embedWithRetries(texts: string[], maxRetries = 2): Promise<number[][]> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.embedder.embedDocuments(texts);
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await sleep(this.backoffBaseMs * Math.pow(3, attempt));
        }
      }
    }
    throw lastError;
  }
}
