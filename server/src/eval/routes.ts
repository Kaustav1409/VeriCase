import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../auth/index.js';
import type { EvalService } from './service.js';

const RunEvalBodySchema = z
  .object({
    case_id: z.string().trim().min(1).optional(),
  })
  .optional()
  .default({});

const UuidSchema = z.string().uuid();

const passthroughMiddleware: RequestHandler = (_req, _res, next) => next();

export function createEvalRouter(
  evalService: EvalService,
  runRateLimiter: RequestHandler = passthroughMiddleware,
): Router {
  const router = Router();

  router.post('/run', runRateLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const parsed = RunEvalBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-VALIDATION',
          message: parsed.error.issues[0]?.message ?? 'Invalid evaluation request body.',
        });
        return;
      }

      const caseId = parsed.data.case_id;
      if (caseId !== undefined && !UuidSchema.safeParse(caseId).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }

      const result = await evalService.runEvaluation(caseId, ownerUserId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/runs', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const runs = await evalService.listRuns(20, ownerUserId);
      res.json({ runs });
    } catch (err) {
      next(err);
    }
  });

  router.get('/runs/:runId', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ownerUserId = req.authUser?.user_id;
      if (!ownerUserId) {
        res.status(401).json({ error_id: 'ERR-AUTH-REQUIRED', message: 'Authentication required. Please sign in.' });
        return;
      }
      const runId = String(req.params.runId ?? '');
      if (!UuidSchema.safeParse(runId).success) {
        res.status(404).json({
          error_id: 'ERR-EVAL-NOT-FOUND',
          message: 'Evaluation run not found.',
        });
        return;
      }

      const run = await evalService.getRun(runId, ownerUserId);
      if (!run) {
        res.status(404).json({
          error_id: 'ERR-EVAL-NOT-FOUND',
          message: 'Evaluation run not found.',
        });
        return;
      }
      res.json(run);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
