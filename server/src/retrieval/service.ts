import type { AppConfig } from '../config.js';
import type { EmbeddingProvider } from '../embedding-adapter/types.js';
import {
  buildFtsQuery,
  fuseWithRrf,
  type HybridRetrievalResult,
} from './hybrid.js';
import type { RetrievalRepository } from './repository.js';

export class HybridRetrievalService {
  constructor(
    private readonly repo: RetrievalRepository,
    private readonly embedder: EmbeddingProvider,
    private readonly cfg: AppConfig,
  ) {}

  async retrieve(
    caseId: string,
    question: string,
    ownerUserId: string,
  ): Promise<HybridRetrievalResult> {
    const owner = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (!owner) {
      throw new Error('Owner user identity is required for hybrid retrieval.');
    }
    const candidateK = Math.max(this.cfg.retrievalTopK * 2, 20);
    const ftsQuery = buildFtsQuery(question);

    const queryVector = await this.embedder.embedQuery(question);

    const [vectorCandidates, ftsCandidates] = await Promise.all([
      this.repo.searchByVector(caseId, queryVector, candidateK, owner),
      ftsQuery
        ? this.repo.searchByFullText(caseId, ftsQuery, candidateK, owner)
        : Promise.resolve([]),
    ]);

    return fuseWithRrf(vectorCandidates, ftsCandidates, {
      topK: this.cfg.retrievalTopK,
      rrfK: this.cfg.rrfK,
      tokenBudget: this.cfg.retrievalTokenBudget,
    });
  }
}
