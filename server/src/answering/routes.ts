import { Router } from 'express';
import { z } from 'zod';
import type { CaseRepository } from '../cases/repository.js';
import type { AnsweringService } from './service.js';

const AskBodySchema = z.object({
  question: z.string().trim().min(3, 'Question must be 3 to 1,000 characters').max(1000),
});

const UuidSchema = z.string().uuid();

export function createAskRouter(deps: {
  caseRepo: CaseRepository;
  answering: AnsweringService;
}): Router {
  const router = Router({ mergeParams: true });

  router.post('/', async (req, res, next) => {
    try {
      const caseId = (req.params as { id: string }).id;
      if (!UuidSchema.safeParse(caseId).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      const existing = await deps.caseRepo.findById(caseId);
      if (!existing) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }

      const parsed = AskBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-11',
          message: parsed.error.issues[0]?.message ?? 'Invalid question.',
        });
        return;
      }

      const response = await deps.answering.ask(caseId, parsed.data.question);
      res.json(response);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
