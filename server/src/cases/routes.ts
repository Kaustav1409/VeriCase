import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/index.js';
import type { DocumentRepository } from '../documents/repository.js';
import type { IngestionQueue } from '../ingestion/queue.js';
import { safeUnlinkStoredFile } from '../ingestion/storage.js';
import type { EvidenceStorage } from '../storage/index.js';
import type { CaseRepository } from './repository.js';
import type { SampleCaseLoader } from './sample-loader.js';

const CreateCaseSchema = z.object({
  title: z.string().trim().min(3, 'Title must be 3 to 120 characters').max(120),
  description: z.string().trim().max(500).optional().default(''),
});

const UpdateCaseSchema = z
  .object({
    title: z.string().trim().min(3, 'Title must be 3 to 120 characters').max(120).optional(),
    description: z.string().trim().max(500, 'Description must be at most 500 characters').optional(),
  })
  .strict()
  .refine((data) => data.title !== undefined || data.description !== undefined, {
    message: 'At least one of title or description must be provided.',
  });

const UuidSchema = z.string().uuid();

export interface CasesRouterCleanupDeps {
  pool: Pool;
  docRepo: DocumentRepository;
  queue: IngestionQueue;
  uploadsDir: string;
  storage?: EvidenceStorage;
}

export function createCasesRouter(
  caseRepo: CaseRepository,
  sampleLoader?: SampleCaseLoader,
  cleanupDeps?: CasesRouterCleanupDeps,
): Router {
  const router = Router();

  router.post('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const parsed = CreateCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-VALIDATION',
          message: parsed.error.issues[0]?.message ?? 'Invalid case input',
        });
        return;
      }
      // Always derive owner from verified req.authUser — never from request body
      const created = await caseRepo.createOwned(
        ownerUserId,
        parsed.data.title,
        parsed.data.description,
      );
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const cases = await caseRepo.listByOwner(ownerUserId);
      res.json({ cases });
    } catch (err) {
      next(err);
    }
  });

  // Registered before /:id so "load-sample" is never matched as a case UUID
  if (sampleLoader) {
    router.post('/load-sample', async (req: AuthenticatedRequest, res, next) => {
      try {
        const ownerUserId = req.authUser?.user_id;
        if (!ownerUserId) {
          res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
          return;
        }
        const result = await sampleLoader.loadSample(ownerUserId);
        res.status(result.httpStatus).json({
          status: result.status,
          already_loaded: result.already_loaded,
          case: result.case,
          documents: result.documents,
          results: result.results,
          retried_document_ids: result.retried_document_ids,
        });
      } catch (err) {
        next(err);
      }
    });
  }

  router.get('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const caseId = String(req.params.id ?? '');
      if (!UuidSchema.safeParse(caseId).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      const found = await caseRepo.findOwnedById(caseId, ownerUserId);
      if (!found) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      res.json(found);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const caseId = String(req.params.id ?? '');
      if (!UuidSchema.safeParse(caseId).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      const parsed = UpdateCaseSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-VALIDATION',
          message: parsed.error.issues[0]?.message ?? 'Invalid case update input.',
        });
        return;
      }
      const updated = await caseRepo.updateOwned(caseId, ownerUserId, parsed.data);
      if (!updated) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const caseId = String(req.params.id ?? '');
      if (!UuidSchema.safeParse(caseId).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }

      // Atomically verify ownership, read stored_names, and delete the case under advisory lock
      let deleted: boolean;
      let storedNames: string[] = [];
      if (cleanupDeps) {
        const resDel = await caseRepo.deleteOwnedWithStoredNames(
          cleanupDeps.pool,
          caseId,
          ownerUserId,
        );
        deleted = resDel.deleted;
        storedNames = resDel.storedNames;
      } else {
        deleted = await caseRepo.deleteOwned(caseId, ownerUserId);
      }

      if (!deleted) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }

      // Cancel pending queued jobs ONLY after ownership & deletion succeeded
      if (cleanupDeps) {
        cleanupDeps.queue.cancelCase(caseId);
      }

      // Safely remove stored objects belonging to this case; surface any real cleanup failure as ERR-12
      let failedCleanupCount = 0;
      if (cleanupDeps && storedNames.length > 0) {
        for (const storedName of storedNames) {
          const deleteRes = cleanupDeps.storage
            ? await cleanupDeps.storage.deleteObject(storedName)
            : await safeUnlinkStoredFile(cleanupDeps.uploadsDir, storedName);
          if (!deleteRes.ok) {
            failedCleanupCount += 1;
          }
        }
      }

      if (failedCleanupCount > 0) {
        console.error(
          JSON.stringify({
            level: 'error',
            error_id: 'ERR-12',
            case_id: caseId,
            failed_cleanup_count: failedCleanupCount,
          }),
        );
        res.status(500).json({
          error_id: 'ERR-12',
          message:
            'Case was removed from search, but one or more stored files could not be deleted from disk.',
          case_id: caseId,
          database_deleted: true,
          failed_cleanup_count: failedCleanupCount,
        });
        return;
      }

      res.json({ deleted: true, case_id: caseId });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
