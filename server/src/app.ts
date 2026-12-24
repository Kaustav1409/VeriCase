import cors from 'cors';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { createAskRouter } from './answering/routes.js';
import { AnsweringService } from './answering/service.js';
import {
  AuthRepository,
  createAuthRouter,
  createRequireAuthMiddleware,
  type AuthenticatedRequest,
  type AuthUser,
} from './auth/index.js';
import { CaseRepository } from './cases/repository.js';
import { createCasesRouter } from './cases/routes.js';
import { SampleCaseLoader } from './cases/sample-loader.js';
import type { AppConfig } from './config.js';
import { DocumentRepository } from './documents/repository.js';
import { createDocumentsRouter } from './documents/routes.js';
import type { EmbeddingProvider } from './embedding-adapter/types.js';
import { EvalRepository } from './eval/repository.js';
import { createEvalRouter } from './eval/routes.js';
import { EvalService } from './eval/service.js';
import { IngestionQueue } from './ingestion/queue.js';
import { IngestionService } from './ingestion/service.js';
import type { LlmProvider } from './llm-adapter/types.js';
import { createFixedWindowRateLimiter } from './middleware/rate-limit.js';
import { RetrievalRepository } from './retrieval/repository.js';
import { HybridRetrievalService } from './retrieval/service.js';
import { createEvidenceStorage, type EvidenceStorage } from './storage/index.js';

export interface AppRateLimitOverrides {
  enabled?: boolean;
  nowFn?: () => number;
  maxEntries?: number;
  keyGenerator?: (req: Request) => string;
}

export interface AppDeps {
  pool: Pool;
  cfg: AppConfig;
  embedder: EmbeddingProvider;
  llm: LlmProvider;
  storage?: EvidenceStorage;
  ingestionBackoffBaseMs?: number;
  healthDbTimeoutMs?: number;
  rateLimit?: AppRateLimitOverrides;
  authNowFn?: () => number;
  /** Test-only synthetic authenticated user for legacy single-user unit tests (forbidden outside NODE_ENV=test). */
  testAuthUser?: AuthUser;
}

const DEFAULT_HEALTH_DB_TIMEOUT_MS = 5000;

async function probeDatabaseHealth(
  pool: Pool,
  timeoutMs: number,
): Promise<{ connected: true; latencyMs: number } | { connected: false; reason: 'timeout' | 'query_error' }> {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const queryPromise = Promise.resolve().then(() => pool.query('SELECT 1'));
  // Absorb any late rejection if timeout wins the race so Node never sees an unhandled rejection
  void queryPromise.then(
    () => undefined,
    () => undefined,
  );

  const timeoutPromise = new Promise<'__TIMEOUT__'>((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve('__TIMEOUT__');
    }, timeoutMs);
    timer.unref?.();
  });

  try {
    const outcome = await Promise.race([
      queryPromise.then(() => '__OK__' as const),
      timeoutPromise,
    ]);
    if (outcome === '__TIMEOUT__' || timedOut) {
      return { connected: false, reason: 'timeout' };
    }
    return { connected: true, latencyMs: Math.max(0, Date.now() - startedAt) };
  } catch {
    return { connected: false, reason: 'query_error' };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }
}

function parseAllowedOrigins(cfg: AppConfig): Set<string> {
  const raw = cfg.corsOrigin?.trim();
  if (raw) {
    return new Set(
      raw
        .split(',')
        .map((o) => o.trim())
        .filter((o) => o.length > 0 && o !== '*'),
    );
  }
  if (cfg.nodeEnv === 'production') {
    return new Set();
  }
  return new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  const allowedOrigins = parseAllowedOrigins(deps.cfg);

  // Trust exactly 1 proxy hop in production (Render reverse proxy); 0 in dev/test unless configured.
  const trustProxyHops = deps.cfg.trustProxyHops ?? (deps.cfg.nodeEnv === 'production' ? 1 : 0);
  app.set('trust proxy', trustProxyHops);

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(
    cors({
      origin(origin, callback) {
        // Allow requests with no Origin header (same-origin, curl, Supertest, server-to-server)
        if (!origin) {
          callback(null, true);
          return;
        }
        callback(null, allowedOrigins.has(origin));
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  if (deps.testAuthUser && deps.cfg.nodeEnv !== 'test') {
    throw new Error('testAuthUser is strictly forbidden outside NODE_ENV=test');
  }

  const storage = deps.storage ?? createEvidenceStorage(deps.cfg);
  const authRepo = new AuthRepository(deps.pool);
  const requireAuth = createRequireAuthMiddleware(authRepo, { nowFn: deps.authNowFn });
  const operationalAuth: express.RequestHandler = deps.testAuthUser
    ? (req, _res, next) => {
        (req as AuthenticatedRequest).authUser = deps.testAuthUser;
        next();
      }
    : requireAuth;
  const caseRepo = new CaseRepository(deps.pool);
  const docRepo = new DocumentRepository(deps.pool);
  const retrievalRepo = new RetrievalRepository(deps.pool);
  const hybridRetrieval = new HybridRetrievalService(retrievalRepo, deps.embedder, deps.cfg);
  const ingestion = new IngestionService(
    deps.pool,
    docRepo,
    deps.embedder,
    deps.cfg,
    deps.ingestionBackoffBaseMs ?? (deps.cfg.nodeEnv === 'test' ? 0 : 250),
    storage,
  );
  const queue = new IngestionQueue(
    ingestion,
    docRepo,
    deps.cfg.uploadsDir,
    deps.cfg.ingestionConcurrency,
  );
  const answering = new AnsweringService(caseRepo, docRepo, hybridRetrieval, deps.llm, deps.cfg);
  const sampleLoader = new SampleCaseLoader(deps.pool, caseRepo, docRepo, queue, deps.cfg, storage);
  const evalRepo = new EvalRepository(deps.pool);
  const evalService = new EvalService(
    deps.pool,
    caseRepo,
    docRepo,
    answering,
    evalRepo,
    deps.cfg,
    {
      embeddingModelId: deps.embedder.modelId,
      llmModelId: deps.llm.modelId,
    },
  );

  app.locals.ingestionQueue = queue;
  app.locals.evalService = evalService;
  app.locals.requireAuth = requireAuth;

  const healthDbTimeoutMs = deps.healthDbTimeoutMs ?? DEFAULT_HEALTH_DB_TIMEOUT_MS;

  app.get('/health', async (_req, res) => {
    const probe = await probeDatabaseHealth(deps.pool, healthDbTimeoutMs);
    const basePayload = {
      embedding_model: deps.embedder.modelId,
      llm_model: deps.llm.modelId,
      queue: queue.getStats(),
    };

    if (!probe.connected) {
      console.warn(
        JSON.stringify({
          level: 'warn',
          event: 'health_db_probe_failed',
          reason: probe.reason,
        }),
      );
      res.status(503).json({
        status: 'degraded',
        database: 'disconnected',
        db_latency_ms: null,
        ...basePayload,
      });
      return;
    }

    res.status(200).json({
      status: 'ok',
      database: 'connected',
      db_latency_ms: probe.latencyMs,
      ...basePayload,
    });
  });

  const rateLimitEnabled = deps.rateLimit?.enabled ?? deps.cfg.nodeEnv !== 'test';
  const defaultUserOrIpKey = (req: Request) => {
    const authUser = (req as AuthenticatedRequest).authUser;
    if (authUser?.user_id) {
      return `user:${authUser.user_id}`;
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  };
  const authRateLimiter = createFixedWindowRateLimiter({
    maxRequests: deps.cfg.authRateLimitMax,
    windowMs: deps.cfg.authRateLimitWindowMs,
    maxEntries: deps.rateLimit?.maxEntries,
    enabled: rateLimitEnabled,
    nowFn: deps.rateLimit?.nowFn,
    keyGenerator: deps.rateLimit?.keyGenerator,
  });
  const askRateLimiter = createFixedWindowRateLimiter({
    maxRequests: deps.cfg.askRateLimitMax,
    windowMs: deps.cfg.askRateLimitWindowMs,
    maxEntries: deps.rateLimit?.maxEntries,
    enabled: rateLimitEnabled,
    nowFn: deps.rateLimit?.nowFn,
    keyGenerator: deps.rateLimit?.keyGenerator ?? defaultUserOrIpKey,
  });
  const evalRunRateLimiter = createFixedWindowRateLimiter({
    maxRequests: deps.cfg.evalRateLimitMax,
    windowMs: deps.cfg.evalRateLimitWindowMs,
    maxEntries: deps.rateLimit?.maxEntries,
    enabled: rateLimitEnabled,
    nowFn: deps.rateLimit?.nowFn,
    keyGenerator: deps.rateLimit?.keyGenerator ?? defaultUserOrIpKey,
  });

  app.use(
    '/auth',
    createAuthRouter({
      authRepo,
      requireAuth,
      sessionTtlHours: deps.cfg.sessionTtlHours,
      authRateLimiter,
      nowFn: deps.authNowFn,
    }),
  );

  // All operational routes require verified authentication before rate-limiting or execution
  app.use(
    '/cases',
    operationalAuth,
    createCasesRouter(caseRepo, sampleLoader, {
      pool: deps.pool,
      docRepo,
      queue,
      uploadsDir: deps.cfg.uploadsDir,
      storage,
    }),
  );
  app.use(
    '/cases/:id/documents',
    operationalAuth,
    createDocumentsRouter({ pool: deps.pool, caseRepo, docRepo, queue, cfg: deps.cfg, storage }),
  );
  app.use(
    '/cases/:id/ask',
    operationalAuth,
    askRateLimiter,
    createAskRouter({ caseRepo, answering }),
  );
  app.use('/eval', operationalAuth, createEvalRouter(evalService, evalRunRateLimiter));

  // Global error handler — never leak stack traces or raw provider secrets (Rule 7)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const typed = err as {
      statusCode?: number;
      errorId?: string;
      message?: string;
      results?: unknown;
    };
    const status = typed.statusCode ?? 500;
    const errorId = typed.errorId ?? 'ERR-INTERNAL';
    const message =
      typed.errorId && typed.message
        ? typed.message
        : 'An unexpected server error occurred. Please try again.';

    console.error(JSON.stringify({ level: 'error', error_id: errorId, status }));
    const body: Record<string, unknown> = { error_id: errorId, message };
    if (typed.errorId && typed.results !== undefined) {
      body.results = typed.results;
    }
    res.status(status).json(body);
  });

  return app;
}
