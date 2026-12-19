import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { CaseRepository } from '../cases/repository.js';
import type { AppConfig } from '../config.js';
import type { IngestionService } from '../ingestion/service.js';
import type { DocumentRepository } from './repository.js';

const UuidSchema = z.string().uuid();

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw).replace(/\0/g, '').replace(/[^\w.\- ()]/g, '_').trim();
  return base.length > 0 ? base.slice(0, 200) : 'document.txt';
}

export function createDocumentsRouter(deps: {
  caseRepo: CaseRepository;
  docRepo: DocumentRepository;
  ingestion: IngestionService;
  cfg: AppConfig;
}): Router {
  const router = Router({ mergeParams: true });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: deps.cfg.maxFileSizeMb * 1024 * 1024,
      files: deps.cfg.maxFilesPerBatch,
    },
  });

  router.get('/', async (req, res, next) => {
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
      const documents = await deps.docRepo.listByCase(caseId);
      res.json({ documents });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', upload.array('files', deps.cfg.maxFilesPerBatch), async (req, res, next) => {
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

      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error_id: 'ERR-01', message: 'No files uploaded.' });
        return;
      }

      await fs.mkdir(deps.cfg.uploadsDir, { recursive: true });
      const results: Array<{ document_id?: string; filename: string; status: string; error_id?: string; message?: string }> = [];

      for (const file of files) {
        const safeName = sanitizeFilename(file.originalname);
        const ext = path.extname(safeName).toLowerCase();
        if (ext !== '.txt') {
          results.push({
            filename: safeName,
            status: 'REJECTED',
            error_id: 'ERR-01',
            message: 'Step 1 vertical slice accepts .txt files.',
          });
          continue;
        }
        if (file.size === 0) {
          results.push({
            filename: safeName,
            status: 'REJECTED',
            error_id: 'ERR-02',
            message: 'File is empty.',
          });
          continue;
        }

        const storedName = `${crypto.randomUUID()}${ext}`;
        const destPath = path.join(deps.cfg.uploadsDir, storedName);
        await fs.writeFile(destPath, file.buffer);

        const doc = await deps.docRepo.create({
          caseId,
          filename: safeName,
          storedName,
          mimeType: file.mimetype || 'text/plain',
          sizeBytes: file.size,
        });

        // Step 1 vertical slice: process inline so caller immediately sees INDEXED
        try {
          await deps.ingestion.ingestTextDocument({
            caseId,
            documentId: doc.document_id,
            filePath: destPath,
            filename: safeName,
          });
          const updated = await deps.docRepo.findById(caseId, doc.document_id);
          results.push({
            document_id: doc.document_id,
            filename: safeName,
            status: updated?.status ?? 'INDEXED',
          });
        } catch {
          results.push({
            document_id: doc.document_id,
            filename: safeName,
            status: 'FAILED',
            error_id: 'ERR-05',
            message: 'Indexing failed due to a temporary service issue.',
          });
        }
      }

      res.status(201).json({ results });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:docId', async (req, res, next) => {
    try {
      const { id: caseId, docId } = req.params as { id: string; docId: string };
      if (!UuidSchema.safeParse(caseId).success || !UuidSchema.safeParse(docId).success) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }
      const deleted = await deps.docRepo.delete(caseId, docId);
      if (!deleted) {
        res.status(404).json({ error_id: 'ERR-14', message: 'Document not found in this case.' });
        return;
      }
      res.json({ deleted: true, document_id: docId });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
