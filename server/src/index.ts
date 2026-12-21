import { createApp } from './app.js';
import { config } from './config.js';
import { createPool } from './db/pool.js';
import { createEmbeddingProvider } from './embedding-adapter/index.js';
import type { IngestionQueue } from './ingestion/queue.js';
import { createLlmProvider } from './llm-adapter/index.js';
import { createGracefulShutdown } from './shutdown.js';

const pool = createPool(config.databaseUrl);
const embedder = createEmbeddingProvider(config);
const llm = createLlmProvider(config);

const app = createApp({ pool, cfg: config, embedder, llm });

async function start() {
  const queue = app.locals.ingestionQueue as IngestionQueue | undefined;
  if (queue) {
    try {
      const recovery = await queue.recoverInterruptedJobs();
      if (recovery.markedFailedCount > 0 || recovery.reenqueuedCount > 0) {
        console.log(
          JSON.stringify({
            level: 'info',
            message: 'Recovered interrupted ingestion jobs on startup',
            ...recovery,
          }),
        );
      }
    } catch {
      console.error(
        JSON.stringify({
          level: 'warn',
          message: 'Startup ingestion recovery skipped (database not reachable yet)',
        }),
      );
    }
  }

  const server = app.listen(config.port, () => {
    console.log(
      JSON.stringify({
        level: 'info',
        message: 'VeriCase server started',
        port: config.port,
        embedding_provider: config.embeddingProvider,
        llm_provider: config.llmProvider,
      }),
    );
  });

  const shutdown = createGracefulShutdown({
    server,
    queue,
    pool,
  });

  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

void start();
