import path from 'node:path';
import type { DocumentRepository } from '../documents/repository.js';
import type { IngestDocumentInput, IngestionService } from './service.js';

export class IngestionQueue {
  private readonly pending: IngestDocumentInput[] = [];
  private readonly queuedIds = new Set<string>();
  private readonly inFlightIds = new Set<string>();
  private readonly idleWaiters: Array<() => void> = [];
  private readonly concurrency: number;

  constructor(
    private readonly ingestion: IngestionService,
    private readonly docRepo: DocumentRepository,
    private readonly uploadsDir: string,
    concurrency = 2,
  ) {
    this.concurrency = Math.max(1, concurrency);
  }

  /**
   * Enqueues a document for background ingestion.
   * Returns false if the document is already queued or currently processing (duplicate protection).
   */
  enqueue(job: IngestDocumentInput): boolean {
    if (this.queuedIds.has(job.documentId) || this.inFlightIds.has(job.documentId)) {
      return false;
    }
    this.queuedIds.add(job.documentId);
    this.pending.push(job);
    this.pump();
    return true;
  }

  isActive(documentId: string): boolean {
    return this.queuedIds.has(documentId) || this.inFlightIds.has(documentId);
  }

  /**
   * Removes any pending (not yet in-flight) jobs belonging to `caseId`.
   * Returns the number of queued jobs cancelled.
   */
  cancelCase(caseId: string): number {
    let cancelled = 0;
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      if (this.pending[i].caseId === caseId) {
        const [removed] = this.pending.splice(i, 1);
        this.queuedIds.delete(removed.documentId);
        cancelled += 1;
      }
    }
    return cancelled;
  }

  getStats(): { pending: number; inFlight: number } {
    return { pending: this.pending.length, inFlight: this.inFlightIds.size };
  }

  /**
   * Startup recovery: marks interrupted EXTRACTING/INDEXING documents as FAILED
   * with a safe retry message and re-enqueues remaining QUEUED documents.
   */
  async recoverInterruptedJobs(): Promise<{ markedFailedCount: number; reenqueuedCount: number }> {
    const { markedFailedCount, queuedDocuments } =
      await this.docRepo.recoverInterruptedDocuments();

    let reenqueuedCount = 0;
    for (const doc of queuedDocuments) {
      const added = this.enqueue({
        caseId: doc.case_id,
        documentId: doc.document_id,
        filePath: path.join(this.uploadsDir, doc.stored_name),
        filename: doc.filename,
      });
      if (added) reenqueuedCount += 1;
    }

    return { markedFailedCount, reenqueuedCount };
  }

  /**
   * Resolves once all currently queued and in-flight jobs finish (useful for tests & graceful shutdown).
   */
  waitForIdle(): Promise<void> {
    if (this.pending.length === 0 && this.inFlightIds.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private pump(): void {
    while (this.inFlightIds.size < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift()!;
      this.queuedIds.delete(job.documentId);
      this.inFlightIds.add(job.documentId);

      void this.ingestion
        .ingestDocument(job)
        .catch(() => {
          // IngestionService already marks FAILED and logs structured error_id
        })
        .finally(() => {
          this.inFlightIds.delete(job.documentId);
          this.pump();
          if (this.pending.length === 0 && this.inFlightIds.size === 0) {
            while (this.idleWaiters.length > 0) {
              const resolve = this.idleWaiters.shift();
              resolve?.();
            }
          }
        });
    }
  }
}
