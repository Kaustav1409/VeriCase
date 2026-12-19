import { Router } from 'express';
import { z } from 'zod';
import type { CaseRepository } from './repository.js';

const CreateCaseSchema = z.object({
  title: z.string().trim().min(3, 'Title must be 3 to 120 characters').max(120),
  description: z.string().trim().max(500).optional().default(''),
});

const UuidSchema = z.string().uuid();

export function createCasesRouter(caseRepo: CaseRepository): Router {
  const router = Router();

  router.post('/', async (req, res, next) => {
    try {
      const parsed = CreateCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error_id: 'ERR-VALIDATION',
          message: parsed.error.issues[0]?.message ?? 'Invalid case input',
        });
        return;
      }
      const created = await caseRepo.create(parsed.data.title, parsed.data.description);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.get('/', async (_req, res, next) => {
    try {
      const cases = await caseRepo.list();
      res.json({ cases });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      if (!UuidSchema.safeParse(req.params.id).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      const found = await caseRepo.findById(req.params.id);
      if (!found) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      res.json(found);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', async (req, res, next) => {
    try {
      if (!UuidSchema.safeParse(req.params.id).success) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      const deleted = await caseRepo.delete(req.params.id);
      if (!deleted) {
        res.status(404).json({ error_id: 'ERR-13', message: 'Case not found.' });
        return;
      }
      res.json({ deleted: true, case_id: req.params.id });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
