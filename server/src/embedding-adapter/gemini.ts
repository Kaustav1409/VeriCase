import { GoogleGenAI } from '@google/genai';
import type { EmbeddingProvider } from './types.js';

export interface GeminiEmbeddingOptions {
  apiKey: string;
  model: string;
  dimensions: number;
  timeoutMs: number;
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly modelId: string;
  readonly dimensions: number;
  private readonly ai: GoogleGenAI;
  private readonly timeoutMs: number;

  constructor(opts: GeminiEmbeddingOptions) {
    if (!opts.apiKey) {
      throw new Error('GEMINI_API_KEY is required when EMBEDDING_PROVIDER=gemini');
    }
    this.modelId = opts.model;
    this.dimensions = opts.dimensions;
    this.timeoutMs = opts.timeoutMs;
    this.ai = new GoogleGenAI({ apiKey: opts.apiKey });
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const results: number[][] = [];
    for (const text of texts) {
      results.push(await this.embedSingle(text, 'RETRIEVAL_DOCUMENT'));
    }
    return results;
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.embedSingle(text, 'RETRIEVAL_QUERY');
  }

  private async embedSingle(
    text: string,
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  ): Promise<number[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.ai.models.embedContent({
        model: this.modelId,
        contents: text,
        config: {
          outputDimensionality: this.dimensions,
          taskType,
          abortSignal: controller.signal,
        },
      });
      const values = response.embeddings?.[0]?.values;
      if (!values || values.length !== this.dimensions) {
        throw new Error('Embedding provider returned unexpected vector dimensions');
      }
      return values;
    } finally {
      clearTimeout(timer);
    }
  }
}
