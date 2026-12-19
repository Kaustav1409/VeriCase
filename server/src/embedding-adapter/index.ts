import type { AppConfig } from '../config.js';
import { GeminiEmbeddingProvider } from './gemini.js';
import { MockEmbeddingProvider } from './mock.js';
import type { EmbeddingProvider } from './types.js';

export type { EmbeddingProvider } from './types.js';
export { GeminiEmbeddingProvider } from './gemini.js';
export { MockEmbeddingProvider } from './mock.js';

export function createEmbeddingProvider(cfg: AppConfig): EmbeddingProvider {
  if (cfg.embeddingProvider === 'mock') {
    return new MockEmbeddingProvider(cfg.embeddingDim);
  }
  return new GeminiEmbeddingProvider({
    apiKey: cfg.geminiApiKey ?? '',
    model: cfg.embeddingModel,
    dimensions: cfg.embeddingDim,
    timeoutMs: cfg.aiTimeoutMs,
  });
}
