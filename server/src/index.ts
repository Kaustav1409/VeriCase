import { createApp } from './app.js';
import { config } from './config.js';
import { createPool } from './db/pool.js';
import { createEmbeddingProvider } from './embedding-adapter/index.js';
import { createLlmProvider } from './llm-adapter/index.js';

const pool = createPool(config.databaseUrl);
const embedder = createEmbeddingProvider(config);
const llm = createLlmProvider(config);

const app = createApp({ pool, cfg: config, embedder, llm });

app.listen(config.port, () => {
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
