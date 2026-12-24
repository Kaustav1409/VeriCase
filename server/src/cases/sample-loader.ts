import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import type { AppConfig } from '../config.js';
import { withTransaction } from '../db/pool.js';
import type { DocumentRecord, DocumentRepository } from '../documents/repository.js';
import type { IngestionQueue } from '../ingestion/queue.js';
import type { IngestDocumentInput } from '../ingestion/service.js';
import { validateUploadedFile, type FileValidationResult } from '../ingestion/validator.js';
import {
  buildCaseStorageKey,
  computeSha256Hex,
  isStorageKeyOwnedByCase,
  LocalEvidenceStorage,
  type EvidenceStorage,
} from '../storage/index.js';
import type { CaseRecord, CaseRepository } from './repository.js';

export const SAMPLE_CASE_TITLE = 'Case 042 — Meridian Lab After-Hours Access';
export const SAMPLE_CASE_DESCRIPTION =
  'Synthetic fictional forensic benchmark case (FOR06) with 6 evidence files, intentional timeline/camera conflicts, and prompt-injection test data.';

export const SAMPLE_FILENAMES = [
  'incident_report.pdf',
  'badge_access.log',
  'team_chat.txt',
  'witness_statement_elena.md',
  'it_audit_notes.txt',
  'adversarial_email.txt',
] as const;

export interface SampleFileLoadItem {
  document_id?: string;
  filename: string;
  status: string;
  error_id?: string;
  message?: string;
}

export interface LoadSampleResult {
  httpStatus: 200 | 201;
  status: 'READY' | 'QUEUED' | 'PROCESSING' | 'PARTIAL';
  already_loaded: boolean;
  case: CaseRecord;
  documents: DocumentRecord[];
  results: SampleFileLoadItem[];
  retried_document_ids: string[];
}

interface PreparedSampleFile {
  filename: string;
  buffer: Buffer;
  sha256: string;
  validation: FileValidationResult;
}

interface PendingQueueJob {
  input: IngestDocumentInput;
  isRetry: boolean;
  resultIndex: number;
}

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function makeSampleError(
  message: string,
  statusCode: number,
  errorId: string,
  results?: SampleFileLoadItem[],
): Error {
  const err = new Error(message) as Error & {
    statusCode: number;
    errorId: string;
    results?: SampleFileLoadItem[];
  };
  err.statusCode = statusCode;
  err.errorId = errorId;
  if (results) err.results = results;
  return err;
}

export class SampleCaseLoader {
  private readonly inFlightByOwner = new Map<string, Promise<LoadSampleResult>>();
  private readonly storage: EvidenceStorage;

  constructor(
    private readonly pool: Pool,
    _caseRepo: CaseRepository,
    private readonly docRepo: DocumentRepository,
    private readonly queue: IngestionQueue,
    private readonly cfg: AppConfig,
    storage?: EvidenceStorage,
  ) {
    this.storage = storage ?? new LocalEvidenceStorage(cfg.uploadsDir);
  }

  private assertOwnerUserId(ownerUserId: string): string {
    const trimmed = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (
      !trimmed ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)
    ) {
      throw makeSampleError(
        'A valid authenticated owner user identity is required to load the sample case.',
        401,
        'ERR-AUTH-REQUIRED',
      );
    }
    return trimmed;
  }

  /**
   * Concurrency-safe per-user entry point:
   * - Validates ownerUserId BEFORE touching filesystem, storage, or database (L-03).
   * - In-process: coalesces simultaneous calls per ownerUserId.
   * - Cross-instance: acquires transaction-scoped PostgreSQL advisory locks
   *   (`vericase:case-title:<ownerUserId>:<title>` then `<case_id>`) so each user
   *   receives their own isolated Case 042 workspace without exposing legacy rows.
   */
  loadSample(ownerUserId: string): Promise<LoadSampleResult> {
    let owner: string;
    try {
      owner = this.assertOwnerUserId(ownerUserId);
    } catch (err) {
      return Promise.reject(err);
    }
    let existing = this.inFlightByOwner.get(owner);
    if (!existing) {
      existing = this.executeLoad(owner).finally(() => {
        this.inFlightByOwner.delete(owner);
      });
      this.inFlightByOwner.set(owner, existing);
    }
    return existing;
  }

  private async prepareSampleFiles(): Promise<PreparedSampleFile[]> {
    const missing: string[] = [];
    const prepared: PreparedSampleFile[] = [];
    const maxFileSizeBytes = this.cfg.maxFileSizeMb * 1024 * 1024;

    for (const filename of SAMPLE_FILENAMES) {
      const fullPath = path.join(this.cfg.sampleDataDir, filename);
      try {
        const buffer = await fs.readFile(fullPath);
        const validation = await validateUploadedFile({
          originalname: filename,
          size: buffer.length,
          buffer,
          maxFileSizeBytes,
        });
        prepared.push({
          filename,
          buffer,
          sha256: sha256Hex(buffer),
          validation,
        });
      } catch {
        missing.push(filename);
      }
    }

    if (missing.length > 0) {
      throw makeSampleError(
        `Sample Case 042 files are missing (${missing.join(', ')}). Run npm run generate:case-042 first.`,
        500,
        'ERR-SAMPLE-MISSING',
      );
    }
    return prepared;
  }

  /**
   * Verifies whether an existing stored document matches the exact generated sample bytes.
   * Returns:
   * - 'MATCH': stored file exists and SHA-256 matches the expected sample content
   * - 'MISSING_FILE': stored file cannot be read from uploadsDir
   * - 'CONTENT_MISMATCH': size or SHA-256 differs (e.g., user-uploaded file sharing the name)
   */
  private async verifyStoredSampleContent(
    doc: DocumentRecord,
    sample: PreparedSampleFile,
  ): Promise<'MATCH' | 'MISSING_FILE' | 'CONTENT_MISMATCH'> {
    if (doc.size_bytes !== sample.buffer.length) {
      return 'CONTENT_MISMATCH';
    }
    if (doc.content_sha256 && doc.content_sha256 !== sample.sha256) {
      return 'CONTENT_MISMATCH';
    }
    if (!isStorageKeyOwnedByCase(doc.stored_name, doc.case_id)) {
      return 'MISSING_FILE';
    }
    try {
      const storedBytes = await this.storage.getObject(doc.stored_name);
      if (!storedBytes) {
        return 'MISSING_FILE';
      }
      return computeSha256Hex(storedBytes) === sample.sha256 ? 'MATCH' : 'CONTENT_MISMATCH';
    } catch {
      return 'MISSING_FILE';
    }
  }

  private async findOrCreateCaseInTx(
    client: PoolClient,
    ownerUserId: string,
  ): Promise<{ caseRecord: CaseRecord; created: boolean }> {
    const existing = await client.query<CaseRecord>(
      `SELECT case_id, owner_user_id, title, description, created_at, updated_at
       FROM cases
       WHERE owner_user_id = $1 AND title = $2
       ORDER BY created_at ASC
       LIMIT 1`,
      [ownerUserId, SAMPLE_CASE_TITLE],
    );
    if (existing.rows[0]) {
      return { caseRecord: existing.rows[0], created: false };
    }

    const caseId = crypto.randomUUID();
    const inserted = await client.query<CaseRecord>(
      `INSERT INTO cases (case_id, title, description, owner_user_id)
       VALUES ($1, $2, $3, $4)
       RETURNING case_id, owner_user_id, title, description, created_at, updated_at`,
      [caseId, SAMPLE_CASE_TITLE, SAMPLE_CASE_DESCRIPTION, ownerUserId],
    );
    return { caseRecord: inserted.rows[0], created: true };
  }

  private async loadCaseSummaryInTx(
    client: PoolClient,
    caseId: string,
    fallback: CaseRecord,
  ): Promise<CaseRecord> {
    const res = await client.query<CaseRecord>(
      `SELECT c.case_id, c.title, c.description, c.created_at, c.updated_at,
              COUNT(d.document_id)::int AS document_count,
              COUNT(d.document_id) FILTER (WHERE d.status = 'INDEXED')::int AS indexed_count
       FROM cases c
       LEFT JOIN documents d ON d.case_id = c.case_id
       WHERE c.case_id = $1
       GROUP BY c.case_id`,
      [caseId],
    );
    return res.rows[0] ?? fallback;
  }

  private async executeLoad(ownerUserId: string): Promise<LoadSampleResult> {
    // 1. Pre-flight disk read and file validation outside the DB transaction
    const sampleFiles = await this.prepareSampleFiles();
    const maxCaseSizeBytes = this.cfg.maxCaseSizeMb * 1024 * 1024;

    const writtenStorageKeys: string[] = [];
    const jobsToEnqueue: PendingQueueJob[] = [];

    let txOutcome: {
      httpStatus: 200 | 201;
      status: LoadSampleResult['status'];
      alreadyLoaded: boolean;
      caseRecord: CaseRecord;
      documents: DocumentRecord[];
      results: SampleFileLoadItem[];
    };

    try {
      txOutcome = await withTransaction(this.pool, async (client) => {
        // Lock 1: Serialize this user's Case 042 sample workflow across all server instances
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `vericase:case-title:${ownerUserId}:${SAMPLE_CASE_TITLE}`,
        ]);

        const { caseRecord, created } = await this.findOrCreateCaseInTx(client, ownerUserId);
        const caseId = caseRecord.case_id;

        // Lock 2: Serialize with per-case manual uploads (createWithinCaseQuota) in consistent order
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [caseId]);

        const existingRes = await client.query<DocumentRecord>(
          `SELECT * FROM documents
           WHERE case_id = $1
           ORDER BY uploaded_at DESC`,
          [caseId],
        );
        const existingDocs = existingRes.rows;

        const existingByName = new Map<string, DocumentRecord[]>();
        for (const doc of existingDocs) {
          const list = existingByName.get(doc.filename) ?? [];
          list.push(doc);
          existingByName.set(doc.filename, list);
        }

        const sumRes = await client.query<{ total_bytes: string | number }>(
          `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes
           FROM documents
           WHERE case_id = $1`,
          [caseId],
        );
        let runningTotalBytes = Number(sumRes.rows[0]?.total_bytes ?? 0);

        const results: SampleFileLoadItem[] = [];
        let newlyAcceptedCount = 0;
        let authenticIndexedCount = 0;

        for (const sample of sampleFiles) {
          const candidates = existingByName.get(sample.filename) ?? [];

          let matchedDoc: DocumentRecord | null = null;
          let missingFileDoc: DocumentRecord | null = null;
          let conflictDoc: DocumentRecord | null = null;

          for (const candidate of candidates) {
            const check = await this.verifyStoredSampleContent(candidate, sample);
            if (check === 'MATCH') {
              matchedDoc = candidate;
              break;
            }
            if (check === 'MISSING_FILE' && !missingFileDoc) {
              missingFileDoc = candidate;
            } else if (check === 'CONTENT_MISMATCH' && !conflictDoc) {
              conflictDoc = candidate;
            }
          }

          if (matchedDoc) {
            if (matchedDoc.status === 'INDEXED') {
              authenticIndexedCount += 1;
              results.push({
                document_id: matchedDoc.document_id,
                filename: matchedDoc.filename,
                status: 'INDEXED',
              });
              continue;
            }

            if (
              matchedDoc.status === 'FAILED' &&
              sample.validation.ok &&
              !this.queue.isActive(matchedDoc.document_id)
            ) {
              const resetRes = await client.query<DocumentRecord>(
                `UPDATE documents
                 SET status = 'QUEUED',
                     error_message = NULL
                 WHERE case_id = $1
                   AND document_id = $2
                   AND status = 'FAILED'
                 RETURNING *`,
                [caseId, matchedDoc.document_id],
              );
              const reset = resetRes.rows[0];
              if (reset) {
                const resultIndex = results.length;
                results.push({
                  document_id: reset.document_id,
                  filename: reset.filename,
                  status: 'QUEUED',
                });
                jobsToEnqueue.push({
                  input: {
                    caseId,
                    documentId: reset.document_id,
                    storageKey: reset.stored_name,
                    filename: reset.filename,
                    expectedSha256: sample.sha256,
                  },
                  isRetry: true,
                  resultIndex,
                });
                continue;
              }
            }

            results.push({
              document_id: matchedDoc.document_id,
              filename: matchedDoc.filename,
              status: matchedDoc.status,
              ...(matchedDoc.error_message ? { message: matchedDoc.error_message } : {}),
            });
            continue;
          }

          // Existing file with same name has missing stored bytes on disk: preserve & report honestly
          if (missingFileDoc) {
            results.push({
              document_id: missingFileDoc.document_id,
              filename: missingFileDoc.filename,
              status: missingFileDoc.status === 'FAILED' ? 'FAILED' : 'REJECTED',
              error_id: 'ERR-05',
              message:
                missingFileDoc.error_message ??
                `Stored file for "${missingFileDoc.filename}" is missing on disk and cannot be verified or retried.`,
            });
            continue;
          }

          // Existing user-uploaded file shares this filename with different content: never overwrite/delete/retry
          if (conflictDoc) {
            results.push({
              document_id: conflictDoc.document_id,
              filename: conflictDoc.filename,
              status: 'REJECTED',
              error_id: 'ERR-SAMPLE-CONFLICT',
              message: `Existing document "${conflictDoc.filename}" has different content and was preserved.`,
            });
            continue;
          }

          // No existing document with this filename -> run full production validation + quota + insert
          if (!sample.validation.ok) {
            results.push({
              filename: sample.validation.safeFilename,
              status: 'REJECTED',
              error_id: sample.validation.errorId,
              message: sample.validation.message,
            });
            continue;
          }

          if (runningTotalBytes + sample.buffer.length > maxCaseSizeBytes) {
            results.push({
              filename: sample.validation.safeFilename,
              status: 'REJECTED',
              error_id: 'ERR-02',
              message: `Case storage limit of ${this.cfg.maxCaseSizeMb} MB exceeded.`,
            });
            continue;
          }

          const storedName = buildCaseStorageKey(caseId, sample.validation.extension);

          try {
            await this.storage.putObject(storedName, sample.buffer, sample.validation.canonicalMime);
            writtenStorageKeys.push(storedName);
          } catch {
            results.push({
              filename: sample.validation.safeFilename,
              status: 'REJECTED',
              error_id: 'ERR-05',
              message: 'Failed to store sample file in storage.',
            });
            continue;
          }

          const documentId = crypto.randomUUID();
          const insRes = await client.query<DocumentRecord>(
            `INSERT INTO documents (document_id, case_id, filename, stored_name, mime_type, size_bytes, content_sha256, storage_provider, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'QUEUED')
             RETURNING *`,
            [
              documentId,
              caseId,
              sample.validation.safeFilename,
              storedName,
              sample.validation.canonicalMime,
              sample.buffer.length,
              sample.sha256,
              this.storage.providerName,
            ],
          );
          const insertedDoc = insRes.rows[0];
          runningTotalBytes += sample.buffer.length;
          newlyAcceptedCount += 1;

          const resultIndex = results.length;
          results.push({
            document_id: insertedDoc.document_id,
            filename: insertedDoc.filename,
            status: 'QUEUED',
          });
          jobsToEnqueue.push({
            input: {
              caseId,
              documentId: insertedDoc.document_id,
              storageKey: storedName,
              filename: insertedDoc.filename,
              expectedSha256: sample.sha256,
            },
            isRetry: false,
            resultIndex,
          });
        }

        // Roll back newly created empty case atomically if 0 of 6 files succeeded
        if (created && newlyAcceptedCount === 0) {
          const firstErr = results.find((r) => r.error_id);
          throw makeSampleError(
            firstErr?.message ?? 'Failed to ingest any Case 042 sample files.',
            firstErr?.error_id === 'ERR-01' || firstErr?.error_id === 'ERR-02' ? 400 : 500,
            firstErr?.error_id ?? 'ERR-05',
            results,
          );
        }

        const refreshedCase = await this.loadCaseSummaryInTx(client, caseId, caseRecord);
        const finalDocsRes = await client.query<DocumentRecord>(
          `SELECT * FROM documents
           WHERE case_id = $1
           ORDER BY uploaded_at DESC`,
          [caseId],
        );

        // Fast path: all 6 sample files are content-verified and INDEXED
        if (!created && authenticIndexedCount === SAMPLE_FILENAMES.length && jobsToEnqueue.length === 0) {
          return {
            httpStatus: 200,
            status: 'READY',
            alreadyLoaded: true,
            caseRecord: refreshedCase,
            documents: finalDocsRes.rows,
            results: [],
          };
        }

        const hasRejectionsOrFailures = results.some(
          (r) => r.status === 'REJECTED' || r.status === 'FAILED',
        );
        const overallStatus: LoadSampleResult['status'] = hasRejectionsOrFailures
          ? 'PARTIAL'
          : created
            ? 'QUEUED'
            : 'PROCESSING';

        return {
          httpStatus: created ? 201 : 200,
          status: overallStatus,
          alreadyLoaded: false,
          caseRecord: refreshedCase,
          documents: finalDocsRes.rows,
          results,
        };
      });
    } catch (err) {
      // Clean up any objects written before transaction rollback/failure
      await Promise.all(
        writtenStorageKeys.map((key) => this.storage.deleteObject(key).catch(() => undefined)),
      );
      throw err;
    }

    // 2. Enqueue committed jobs ONLY after transaction COMMIT.
    //    If enqueue fails while the doc is not active in the queue, mark it FAILED so it is never stuck in QUEUED.
    const retriedDocumentIds: string[] = [];
    let enqueueFailureOccurred = false;

    for (const job of jobsToEnqueue) {
      let enqueued = false;
      try {
        enqueued = this.queue.enqueue(job.input);
      } catch {
        enqueued = false;
      }

      if (enqueued) {
        if (job.isRetry) {
          retriedDocumentIds.push(job.input.documentId);
        }
      } else if (!this.queue.isActive(job.input.documentId)) {
        enqueueFailureOccurred = true;
        const failMsg = 'Failed to enqueue document for ingestion. Please retry.';
        await this.docRepo.updateStatus(job.input.caseId, job.input.documentId, 'FAILED', {
          errorMessage: failMsg,
        });
        txOutcome.results[job.resultIndex] = {
          document_id: job.input.documentId,
          filename: job.input.filename,
          status: 'FAILED',
          error_id: 'ERR-05',
          message: failMsg,
        };
      }
    }

    let finalDocuments = txOutcome.documents;
    let finalStatus = txOutcome.status;
    if (enqueueFailureOccurred) {
      finalDocuments = await this.docRepo.listOwnedByCase(
        txOutcome.caseRecord.case_id,
        ownerUserId,
      );
      finalStatus = 'PARTIAL';
    }

    return {
      httpStatus: txOutcome.httpStatus,
      status: finalStatus,
      already_loaded: txOutcome.alreadyLoaded,
      case: txOutcome.caseRecord,
      documents: finalDocuments,
      results: txOutcome.results,
      retried_document_ids: retriedDocumentIds,
    };
  }
}
