import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load repo root .env.local / .env first, then server/.env if present
dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env.local') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const ConfigSchema = z.object({
  port: z.coerce.number().int().positive().default(4000),
  nodeEnv: z.enum(['development', 'test', 'production']).default('development'),
  corsOrigin: z.string().optional(),
  databaseUrl: z
    .string()
    .min(1)
    .default('postgres://vericase:vericase@localhost:5432/vericase'),
  embeddingProvider: z.enum(['gemini', 'mock']).default('gemini'),
  llmProvider: z.enum(['gemini', 'mock']).default('gemini'),
  geminiApiKey: z.string().optional(),
  embeddingModel: z.string().min(1).default('gemini-embedding-001'),
  embeddingDim: z.coerce.number().int().min(64).max(2000).default(768),
  llmModel: z.string().min(1).default('gemini-3.5-flash-lite'),
  llmTemperature: z.coerce.number().min(0).max(0.5).default(0.1),
  chunkMinTokens: z.coerce.number().int().positive().default(400),
  chunkMaxTokens: z.coerce.number().int().positive().default(800),
  chunkOverlapRatio: z.coerce.number().min(0.05).max(0.4).default(0.15),
  logChunkMinTokens: z.coerce.number().int().positive().default(150),
  logChunkMaxTokens: z.coerce.number().int().positive().default(400),
  retrievalTopK: z.coerce.number().int().min(1).max(30).default(10),
  retrievalTokenBudget: z.coerce.number().int().min(500).max(16000).default(4500),
  vectorMinSim: z.coerce.number().min(0).max(1).default(0.35),
  rrfK: z.coerce.number().int().min(1).max(1000).default(60),
  maxFileSizeMb: z.coerce.number().positive().default(10),
  maxFilesPerBatch: z.coerce.number().int().positive().default(20),
  maxCaseSizeMb: z.coerce.number().positive().default(50),
  ingestionConcurrency: z.coerce.number().int().min(1).max(8).default(2),
  aiTimeoutMs: z.coerce.number().int().positive().default(25000),
  evalPacingMs: z.coerce.number().int().min(0).default(1500),
  askRateLimitMax: z.coerce.number().int().min(1).max(1000).default(30),
  askRateLimitWindowMs: z.coerce.number().int().min(1000).max(3600000).default(60000),
  evalRateLimitMax: z.coerce.number().int().min(1).max(100).default(3),
  evalRateLimitWindowMs: z.coerce.number().int().min(1000).max(3600000).default(300000),
  trustProxyHops: z.coerce.number().int().min(0).max(5).optional(),
  storageProvider: z.enum(['local']).default('local'),
  uploadsDir: z
    .string()
    .default(path.resolve(__dirname, '../../uploads')),
  sampleDataDir: z
    .string()
    .default(path.resolve(__dirname, '../../sample-data/case-042')),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return ConfigSchema.parse({
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    corsOrigin: env.CORS_ORIGIN,
    databaseUrl: env.DATABASE_URL,
    embeddingProvider: env.EMBEDDING_PROVIDER,
    llmProvider: env.LLM_PROVIDER,
    geminiApiKey: env.GEMINI_API_KEY,
    embeddingModel: env.EMBEDDING_MODEL,
    embeddingDim: env.EMBEDDING_DIM,
    llmModel: env.LLM_MODEL,
    llmTemperature: env.LLM_TEMPERATURE,
    chunkMinTokens: env.CHUNK_MIN_TOKENS,
    chunkMaxTokens: env.CHUNK_MAX_TOKENS,
    chunkOverlapRatio: env.CHUNK_OVERLAP_RATIO,
    logChunkMinTokens: env.LOG_CHUNK_MIN_TOKENS,
    logChunkMaxTokens: env.LOG_CHUNK_MAX_TOKENS,
    retrievalTopK: env.RETRIEVAL_TOP_K,
    retrievalTokenBudget: env.RETRIEVAL_TOKEN_BUDGET,
    vectorMinSim: env.VECTOR_MIN_SIM,
    rrfK: env.RRF_K,
    maxFileSizeMb: env.MAX_FILE_SIZE_MB,
    maxFilesPerBatch: env.MAX_FILES_PER_BATCH,
    maxCaseSizeMb: env.MAX_CASE_SIZE_MB,
    ingestionConcurrency: env.INGESTION_CONCURRENCY,
    aiTimeoutMs: env.AI_TIMEOUT_MS,
    evalPacingMs: env.EVAL_PACING_MS,
    askRateLimitMax: env.ASK_RATE_LIMIT_MAX,
    askRateLimitWindowMs: env.ASK_RATE_LIMIT_WINDOW_MS,
    evalRateLimitMax: env.EVAL_RATE_LIMIT_MAX,
    evalRateLimitWindowMs: env.EVAL_RATE_LIMIT_WINDOW_MS,
    trustProxyHops: env.TRUST_PROXY_HOPS,
    storageProvider: env.STORAGE_PROVIDER,
    uploadsDir: env.UPLOADS_DIR,
    sampleDataDir: env.SAMPLE_DATA_DIR,
  });
}

export const config = loadConfig();
