import type { AppConfig } from '../config.js';
import { GeminiLlmProvider } from './gemini.js';
import { MockLlmProvider } from './mock.js';
import type { LlmProvider } from './types.js';

export * from './types.js';
export { GeminiLlmProvider, buildUserPrompt } from './gemini.js';
export { MockLlmProvider } from './mock.js';

export function createLlmProvider(cfg: AppConfig): LlmProvider {
  if (cfg.llmProvider === 'mock') {
    return new MockLlmProvider();
  }
  return new GeminiLlmProvider({
    apiKey: cfg.geminiApiKey ?? '',
    model: cfg.llmModel,
    temperature: cfg.llmTemperature,
    timeoutMs: cfg.aiTimeoutMs,
  });
}
