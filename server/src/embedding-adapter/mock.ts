import type { EmbeddingProvider } from './types.js';

/**
 * Deterministic offline embedding provider for unit/integration tests (Amendment A7).
 * Maps normalized tokens into fixed-dimension L2-normalized vectors so overlapping
 * vocabulary produces reproducible high cosine similarity.
 */
export class MockEmbeddingProvider implements EmbeddingProvider {
  readonly modelId = 'mock-embedding-v1';
  readonly dimensions: number;

  constructor(dimensions = 768) {
    this.dimensions = dimensions;
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    return texts.map((t) => this.encode(t));
  }

  async embedQuery(text: string): Promise<number[]> {
    return this.encode(text);
  }

  private encode(text: string): number[] {
    const vec = new Array<number>(this.dimensions).fill(0);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9#.:_-]+/g, ' ')
      .split(/\s+/)
      .filter((tok) => tok.length >= 2);

    if (tokens.length === 0) {
      vec[0] = 1;
      return vec;
    }

    for (const token of tokens) {
      let hash = 2166136261;
      for (let i = 0; i < token.length; i += 1) {
        hash ^= token.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      const idx = Math.abs(hash) % this.dimensions;
      vec[idx] += 1;
    }

    const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
    return vec.map((v) => v / norm);
  }
}
