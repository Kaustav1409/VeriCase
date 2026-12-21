import path from 'node:path';
import type { DocumentRepository } from '../documents/repository.js';
import type { IngestDocumentInput, IngestionService } from './service.js';

export class IngestionQueue {
  private readonly pending: IngestDocumentInput[] = [];
  private readonly queuedIds = new Set<string>();
  private readonly inFlightIds = new Set<string>();
  private readonly idleWaiters: Array<() => void> = [];
  private readonly drainWaiters: Array<() => void> = [];
  private readonly concurrency: number;
  private shuttingDown = false;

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
   * Returns false if shutdown has begun or the document is already queued/processing.
   */
  enqueue(job: IngestDocumentInput): boolean {
    if (this.shuttingDown) {
      return false;
    }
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
        storageKey: doc.stored_name,
        filePath: path.join(this.uploadsDir, doc.stored_name),
        filename: doc.filename,
        expectedSha256: doc.content_sha256 ?? null,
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

  /**
   * Initiates graceful queue shutdown: stops accepting new jobs and stops starting
   * additional pending jobs (preserving QUEUED DB records for startup recovery),
   * while resolving once all currently executing in-flight jobs finish.
   */
  drainInFlight(): Promise<void> {
    this.shuttingDown = true;
    if (this.inFlightIds.size === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.drainWaiters.push(resolve);
    });
  }

  private pump(): void {
    if (this.shuttingDown) {
      return;
    }
    while (!this.shuttingDown && this.inFlightIds.size < this.concurrency && this.pending.length > 0) {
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
          if (!this.shuttingDown) {
            this.pump();
          }
          if (this.inFlightIds.size === 0) {
            while (this.drainWaiters.length > 0) {
              const resolve = this.drainWaiters.shift();
              resolve?.();
            }
          }
          if (!this.shuttingDown && this.pending.length === 0 && this.inFlightIds.size === 0) {
            while (this.idleWaiters.length > 0) {
              const resolve = this.idleWaiters.shift();
              resolve?.();
            }
          }
        });
    }
  }
}
