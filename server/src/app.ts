import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { createAskRouter } from './answering/routes.js';
import { AnsweringService } from './answering/service.js';
import { CaseRepository } from './cases/repository.js';
import { createCasesRouter } from './cases/routes.js';
import type { AppConfig } from './config.js';
import { DocumentRepository } from './documents/repository.js';
import { createDocumentsRouter } from './documents/routes.js';
import type { EmbeddingProvider } from './embedding-adapter/types.js';
import { IngestionService } from './ingestion/service.js';
import type { LlmProvider } from './llm-adapter/types.js';
import { RetrievalRepository } from './retrieval/repository.js';
import { HybridRetrievalService } from './retrieval/service.js';

export interface AppDeps {
  pool: Pool;
  cfg: AppConfig;
  embedder: EmbeddingProvider;
  llm: LlmProvider;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  const caseRepo = new CaseRepository(deps.pool);
  const docRepo = new DocumentRepository(deps.pool);
  const retrievalRepo = new RetrievalRepository(deps.pool);
  const hybridRetrieval = new HybridRetrievalService(retrievalRepo, deps.embedder, deps.cfg);
  const ingestion = new IngestionService(deps.pool, docRepo, deps.embedder, deps.cfg);
  const answering = new AnsweringService(docRepo, hybridRetrieval, deps.llm, deps.cfg);

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      embedding_model: deps.embedder.modelId,
      llm_model: deps.llm.modelId,
    });
  });

  app.use('/cases', createCasesRouter(caseRepo));
  app.use(
    '/cases/:id/documents',
    createDocumentsRouter({ caseRepo, docRepo, ingestion, cfg: deps.cfg }),
  );
  app.use('/cases/:id/ask', createAskRouter({ caseRepo, answering }));

  // Global error handler — never leak stack traces or raw provider secrets (Rule 7)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const typed = err as { statusCode?: number; errorId?: string; message?: string };
    const status = typed.statusCode ?? 500;
    const errorId = typed.errorId ?? 'ERR-INTERNAL';
    const message =
      typed.errorId && typed.message
        ? typed.message
        : 'An unexpected server error occurred. Please try again.';

    console.error(JSON.stringify({ level: 'error', error_id: errorId, status }));
    res.status(status).json({ error_id: errorId, message });
  });

  return app;
}
