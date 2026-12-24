import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/index.js';
import type { CaseRepository } from '../cases/repository.js';
import type { AppConfig } from '../config.js';
import type { IngestionQueue } from '../ingestion/queue.js';
import { sanitizeFilename, validateUploadedFile } from '../ingestion/validator.js';
import {
  buildCaseStorageKey,
  computeSha256Hex,
  isStorageKeyOwnedByCase,
  LocalEvidenceStorage,
  type EvidenceStorage,
} from '../storage/index.js';
import type { DocumentRepository } from './repository.js';

export { sanitizeFilename };

const UuidSchema = z.string().uuid();

export function createDocumentsRouter(deps: {
  pool: Pool;
  caseRepo: CaseRepository;
  docRepo: DocumentRepository;
  queue: IngestionQueue;
  cfg: AppConfig;
  storage?: EvidenceStorage;
}): Router {
  const router = Router({ mergeParams: true });
  const storage = deps.storage ?? new LocalEvidenceStorage(deps.cfg.uploadsDir);
  const maxFileSizeBytes = deps.cfg.maxFileSizeMb * 1024 * 1024;
  const maxCaseSizeBytes = deps.cfg.maxCaseSizeMb * 1024 * 1024;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFileSizeBytes,
      files: deps.cfg.maxFilesPerBatch,
    },
  });

  // Wrap multer middleware so size/count limit errors map cleanly to 400 ERR-02
  const handleUploadMiddleware = (req: Request, res: Response, next: NextFunction) => {
    upload.array('files', deps.cfg.maxFilesPerBatch)(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({
            error_id: 'ERR-02',
            message: `File exceeds the ${deps.cfg.maxFileSizeMb} MB limit.`,
          });
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          res.status(400).json({
            error_id: 'ERR-02',
            message: `Cannot upload more than ${deps.cfg.maxFilesPerBatch} files per batch.`,
          });
          return;
        }
        res.status(400).json({
          error_id: 'ERR-01',
          message: 'Invalid multipart file upload request.',
        });
        return;
      }
      next(err);
    });
  };

  // Authorize parent case ownership BEFORE Multer buffers multipart uploads in memory (M-02 / L-01)
  const verifyOwnedCaseMiddleware = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({
          error_id: 'ERR-AUTH-REQUIRED',
          message: 'Authentication required. Please sign in.',
        });
        return;
      }
      const caseId = (req.params as { id: string }).id;
      if (!UuidSchema.safeParse(caseId).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      const existing = await deps.caseRepo.findOwnedById(caseId, ownerUserId);
      if (!existing) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };

  router.get('/', verifyOwnedCaseMiddleware, async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser!.user_id;
      const caseId = (req.params as { id: string }).id;
      const documents = await deps.docRepo.listOwnedByCase(caseId, ownerUserId);
      res.json({ documents });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/',
    verifyOwnedCaseMiddleware,
    handleUploadMiddleware,
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const caseId = (req.params as { id: string }).id;

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error_id: 'ERR-01', message: 'No files uploaded.' });
        return;
      }

      const results: Array<{
        document_id?: string;
        filename: string;
        status: string;
        error_id?: string;
        message?: string;
      }> = [];

      for (const file of files) {
        const validation = await validateUploadedFile({
          originalname: file.originalname,
          size: file.size,
          buffer: file.buffer,
          maxFileSizeBytes,
        });

        if (!validation.ok) {
          results.push({
            filename: validation.safeFilename,
            status: 'REJECTED',
            error_id: validation.errorId,
            message: validation.message,
          });
          continue;
        }

        const storedName = buildCaseStorageKey(caseId, validation.extension);
        const contentSha256 = computeSha256Hex(file.buffer);

        // Enforce 50 MB per-case storage quota transactionally before persisting bytes
        const quotaRes = await deps.docRepo.createWithinCaseQuota(
          deps.pool,
          {
            caseId,
            filename: validation.safeFilename,
            storedName,
            mimeType: validation.canonicalMime,
            sizeBytes: file.size,
            contentSha256,
            storageProvider: storage.providerName,
          },
          maxCaseSizeBytes,
        );

        if (!quotaRes.ok) {
          results.push({
            filename: validation.safeFilename,
            status: 'REJECTED',
            error_id: 'ERR-02',
            message: `Case storage limit of ${deps.cfg.maxCaseSizeMb} MB exceeded.`,
          });
          continue;
        }

        try {
          await storage.putObject(storedName, file.buffer, validation.canonicalMime);
        } catch {
          await deps.docRepo.deleteOwnedAndReturn(
            caseId,
            quotaRes.document.document_id,
            req.authUser!.user_id,
          );
          results.push({
            filename: validation.safeFilename,
            status: 'REJECTED',
            error_id: 'ERR-05',
            message: 'Failed to store uploaded file.',
          });
          continue;
        }

        deps.queue.enqueue({
          caseId,
          documentId: quotaRes.document.document_id,
          storageKey: storedName,
          filename: validation.safeFilename,
          expectedSha256: contentSha256,
        });

        results.push({
          document_id: quotaRes.document.document_id,
          filename: validation.safeFilename,
          status: 'QUEUED',
        });
      }

      res.status(201).json({ results });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /cases/:id/documents/:docId/retry
   * Retries a FAILED document strictly within the active case, resetting status atomically
   * from FAILED -> QUEUED and preventing duplicate concurrent processing.
   */
  router.post('/:docId/retry', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const { id: caseId, docId } = req.params as { id: string; docId: string };
      if (!UuidSchema.safeParse(caseId).success || !UuidSchema.safeParse(docId).success) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }

      const ownedCase = await deps.caseRepo.findOwnedById(caseId, ownerUserId);
      if (!ownedCase) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }

      const doc = await deps.docRepo.findOwnedById(caseId, docId, ownerUserId);
      if (!doc) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }

      if (doc.status === 'INDEXED') {
        res.status(409).json({
          error_id: 'ERR-RETRY-INVALID',
          message: 'Document is already indexed and does not need retry.',
        });
        return;
      }

      if (doc.status !== 'FAILED' || deps.queue.isActive(docId)) {
        res.status(409).json({
          error_id: 'ERR-RETRY-IN-PROGRESS',
          message: 'Document is already queued or currently processing.',
        });
        return;
      }

      if (!isStorageKeyOwnedByCase(doc.stored_name, caseId)) {
        res.status(404).json({
          error_id: 'ERR-03',
          message: 'Stored source file is no longer available. Please delete and re-upload.',
        });
        return;
      }

      const storedBytes = await storage.getObject(doc.stored_name).catch(() => null);
      if (!storedBytes) {
        res.status(404).json({
          error_id: 'ERR-03',
          message: 'Stored source file is no longer available. Please delete and re-upload.',
        });
        return;
      }

      if (doc.content_sha256 && computeSha256Hex(storedBytes) !== doc.content_sha256) {
        res.status(422).json({
          error_id: 'ERR-03',
          message: 'Stored source file failed integrity verification. Please delete and re-upload.',
        });
        return;
      }

      const resetDoc = await deps.docRepo.resetForRetry(caseId, docId);
      if (!resetDoc) {
        res.status(409).json({
          error_id: 'ERR-RETRY-IN-PROGRESS',
          message: 'Document status changed; retry could not be started.',
        });
        return;
      }

      deps.queue.enqueue({
        caseId,
        documentId: resetDoc.document_id,
        storageKey: resetDoc.stored_name,
        filename: resetDoc.filename,
        expectedSha256: resetDoc.content_sha256 ?? null,
      });

      res.status(202).json({
        document_id: resetDoc.document_id,
        status: 'QUEUED',
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:docId', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const { id: caseId, docId } = req.params as { id: string; docId: string };
      if (!UuidSchema.safeParse(caseId).success || !UuidSchema.safeParse(docId).success) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }
      // Atomic owner-scoped delete eliminates TOCTOU between ownership check and deletion (L-03)
      const deleted = await deps.docRepo.deleteOwnedAndReturn(caseId, docId, ownerUserId);
      if (!deleted) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }

      // Clean up stored object safely; report real deletion failures explicitly (ERR-12)
      const deleteRes = await storage.deleteObject(deleted.stored_name);
      if (!deleteRes.ok) {
        console.error(
          JSON.stringify({
            level: 'error',
            error_id: 'ERR-12',
            case_id: caseId,
            document_id: docId,
            reason: deleteRes.reason,
          }),
        );
        res.status(500).json({
          error_id: 'ERR-12',
          message:
            'Document was removed from search, but its stored file could not be deleted from storage.',
          document_id: docId,
          database_deleted: true,
        });
        return;
      }

      res.json({ deleted: true, document_id: docId });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
