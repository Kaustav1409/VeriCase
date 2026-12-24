import crypto from 'node:crypto';
import { ZodError } from 'zod';
import {
  validateCitations,
  type ValidatedCitation,
  type ValidatedExcerpt,
} from '../citation-gate/index.js';
import type { CaseRepository } from '../cases/repository.js';
import type { AppConfig } from '../config.js';
import type { DocumentRepository } from '../documents/repository.js';
import type {
  AnswerStatus,
  GroundedAnswerRequest,
  LlmAnswerOutput,
  LlmProvider,
  NumberedEvidence,
} from '../llm-adapter/types.js';
import {
  shouldAbstainLayer1,
  type HybridRetrievalResult,
  type HybridSegment,
} from '../retrieval/hybrid.js';
import type { HybridRetrievalService } from '../retrieval/service.js';

export type CitationItem = ValidatedCitation;
export type ExcerptItem = ValidatedExcerpt;

export interface AskResponse {
  turn_id: string;
  status: AnswerStatus;
  answer_text: string;
  uncertainty_notes: string | null;
  citations: CitationItem[];
  excerpts: ExcerptItem[];
}

export interface AskDiagnostics {
  retrieved_docs: string[];
  retrieved_segment_count: number;
  best_vector_similarity: number;
  fts_match_count: number;
  layer1_abstained: boolean;
  citations_valid: boolean;
  retry_attempted: boolean;
}

export interface AskWithDiagnosticsResult {
  response: AskResponse;
  diagnostics: AskDiagnostics;
}

export type LlmErrorCause =
  | 'rate_limit_429'
  | 'upstream_5xx'
  | 'timeout'
  | 'empty_response'
  | 'network_error'
  | 'provider_4xx'
  | 'unknown_provider_error';

export interface ClassifiedLlmError {
  cause: LlmErrorCause;
  upstreamStatus: number | null;
  retryable: boolean;
}

const NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

function extractUpstreamStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const rec = err as { status?: unknown; statusCode?: unknown; message?: unknown };
  for (const candidate of [rec.status, rec.statusCode]) {
    if (
      typeof candidate === 'number' &&
      Number.isInteger(candidate) &&
      candidate >= 100 &&
      candidate <= 599
    ) {
      return candidate;
    }
  }
  if (typeof rec.message === 'string') {
    const match = rec.message.match(/"code"\s*:\s*(\d{3})\b/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed >= 100 && parsed <= 599) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Classifies LLM provider errors into safe, non-secret diagnostic categories.
 * Only transient HTTP 429 and 503 are eligible for a single bounded retry.
 */
export function classifyLlmProviderError(err: unknown): ClassifiedLlmError {
  const errObj = err && typeof err === 'object' ? (err as { name?: unknown; code?: unknown; message?: unknown }) : null;

  if (errObj?.name === 'AbortError') {
    return { cause: 'timeout', upstreamStatus: null, retryable: false };
  }

  const status = extractUpstreamStatus(err);
  if (status === 429) {
    return { cause: 'rate_limit_429', upstreamStatus: 429, retryable: true };
  }
  if (status === 503) {
    return { cause: 'upstream_5xx', upstreamStatus: 503, retryable: true };
  }
  if (status !== null && status >= 500 && status <= 599) {
    return { cause: 'upstream_5xx', upstreamStatus: status, retryable: false };
  }
  if (status !== null && status >= 400 && status <= 499) {
    return { cause: 'provider_4xx', upstreamStatus: status, retryable: false };
  }

  if (err instanceof Error && err.message === 'Empty response from LLM provider') {
    return { cause: 'empty_response', upstreamStatus: null, retryable: false };
  }

  if (
    err instanceof TypeError ||
    (typeof errObj?.code === 'string' && NETWORK_ERROR_CODES.has(errObj.code))
  ) {
    return { cause: 'network_error', upstreamStatus: null, retryable: false };
  }

  return { cause: 'unknown_provider_error', upstreamStatus: null, retryable: false };
}

function sleep(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

export const DEFAULT_LLM_TRANSIENT_RETRY_DELAY_MS = 1500;

function makeAppError(message: string, statusCode: number, errorId: string): Error {
  const err = new Error(message) as Error & { statusCode: number; errorId: string };
  err.statusCode = statusCode;
  err.errorId = errorId;
  return err;
}

export function formatLocation(
  seg: Pick<HybridSegment, 'page_number' | 'line_start' | 'line_end' | 'chunk_index'>,
): string {
  if (seg.page_number !== null) {
    return `Page ${seg.page_number}`;
  }
  if (seg.line_start !== null && seg.line_end !== null) {
    return seg.line_start === seg.line_end
      ? `Line ${seg.line_start}`
      : `Lines ${seg.line_start}-${seg.line_end}`;
  }
  return `Chunk ${seg.chunk_index + 1}`;
}

export class AnsweringService {
  constructor(
    private readonly caseRepo: CaseRepository,
    private readonly docRepo: DocumentRepository,
    private readonly hybridRetrieval: HybridRetrievalService,
    private readonly llm: LlmProvider,
    private readonly cfg: AppConfig,
    private readonly transientRetryDelayMs: number = DEFAULT_LLM_TRANSIENT_RETRY_DELAY_MS,
  ) {}

  private async invokeLlm(req: GroundedAnswerRequest): Promise<LlmAnswerOutput> {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const attemptStart = Date.now();
      try {
        return await this.llm.generateGroundedAnswer(req);
      } catch (err) {
        if (err instanceof ZodError || err instanceof SyntaxError) {
          throw makeAppError(
            'The AI returned an improperly formatted response and was blocked for safety. Please retry.',
            502,
            'ERR-08',
          );
        }

        const classified = classifyLlmProviderError(err);
        const elapsedMs = Math.max(0, Date.now() - attemptStart);

        // Log strictly sanitized diagnostics only (Rule 7: never log secrets, raw errors, or evidence)
        console.error(
          JSON.stringify({
            level: 'warn',
            error_id: 'ERR-07',
            cause: classified.cause,
            upstream_status: classified.upstreamStatus,
            retry_attempt: attempt,
            elapsed_ms: elapsedMs,
          }),
        );

        if (classified.retryable && attempt === 1) {
          await sleep(this.transientRetryDelayMs);
          continue;
        }

        throw makeAppError(
          'AI response service is temporarily unavailable. Please try again shortly.',
          503,
          'ERR-07',
        );
      }
    }

    throw makeAppError(
      'AI response service is temporarily unavailable. Please try again shortly.',
      503,
      'ERR-07',
    );
  }

  async ask(caseId: string, question: string, ownerUserId: string): Promise<AskResponse> {
    const { response } = await this.askWithDiagnostics(caseId, question, ownerUserId);
    return response;
  }

  /**
   * Internal answering entrypoint that also returns retrieval & citation-gate diagnostics
   * (used by FR-22 /eval to compute Recall@K from retrieved candidates without exposing
   * internal diagnostics on the public POST /cases/:id/ask response).
   * Requires verified ownerUserId (fails closed if omitted).
   */
  async askWithDiagnostics(
    caseId: string,
    question: string,
    ownerUserId: string,
  ): Promise<AskWithDiagnosticsResult> {
    const owner = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
    if (!owner) {
      throw new Error('Owner user identity is required for answering.');
    }

    // Verify case ownership BEFORE document enumeration, embedding, retrieval, or generation (L-02)
    const ownedCase = await this.caseRepo.findOwnedById(caseId, owner);
    if (!ownedCase) {
      throw makeAppError('Case not found.', 404, 'ERR-13');
    }

    const caseDocs = await this.docRepo.listOwnedByCase(caseId, owner);
    const indexedDocumentIds = new Set(
      caseDocs.filter((d) => d.status === 'INDEXED').map((d) => d.document_id),
    );
    if (indexedDocumentIds.size === 0) {
      throw makeAppError(
        'Upload and index at least one document before asking questions.',
        400,
        'ERR-10',
      );
    }

    let retrieval: HybridRetrievalResult;
    try {
      retrieval = await this.hybridRetrieval.retrieve(caseId, question, owner);
    } catch {
      throw makeAppError(
        'Unable to search case evidence right now. Please try again.',
        503,
        'ERR-06',
      );
    }

    const retrievedDocs = Array.from(new Set(retrieval.segments.map((seg) => seg.filename)));

    // Amendment A1 Layer-1 Abstention Gate (pre-LLM):
    // Abstain ONLY when bestVectorSimilarity < VECTOR_MIN_SIM AND ftsMatchCount === 0 (or 0 segments).
    if (shouldAbstainLayer1(retrieval, this.cfg.vectorMinSim)) {
      return {
        response: {
          turn_id: crypto.randomUUID(),
          status: 'ABSTAINED',
          answer_text:
            'The uploaded case documents do not contain sufficient evidence to answer this question.',
          uncertainty_notes:
            'No sufficiently relevant passages or matching forensic terms were found in the indexed case documents.',
          citations: [],
          excerpts: [],
        },
        diagnostics: {
          retrieved_docs: retrievedDocs,
          retrieved_segment_count: retrieval.segments.length,
          best_vector_similarity: retrieval.bestVectorSimilarity,
          fts_match_count: retrieval.ftsMatchCount,
          layer1_abstained: true,
          citations_valid: true,
          retry_attempted: false,
        },
      };
    }

    // Rule 2: LLM never sees DB IDs — build server-side map [1..K] -> segment
    const segmentMap = new Map<number, HybridSegment>();
    const numberedEvidence: NumberedEvidence[] = retrieval.segments.map((seg, idx) => {
      const num = idx + 1;
      segmentMap.set(num, seg);
      return {
        citationNumber: num,
        filename: seg.filename,
        locationLabel: formatLocation(seg),
        content: seg.content,
      };
    });

    // Attempt 1 — infrastructure / parse errors throw immediately (never retried as citation failures)
    const firstOutput = await this.invokeLlm({
      question,
      evidence: numberedEvidence,
    });

    const firstValidation = validateCitations({
      caseId,
      llmOutput: firstOutput,
      segmentMap,
      indexedDocumentIds,
      formatLocation,
    });

    if (firstValidation.ok) {
      return {
        response: {
          turn_id: crypto.randomUUID(),
          status: firstValidation.status,
          answer_text: firstOutput.answer_text,
          uncertainty_notes: firstOutput.uncertainty_notes ?? null,
          citations: firstValidation.citations,
          excerpts: firstValidation.excerpts,
        },
        diagnostics: {
          retrieved_docs: retrievedDocs,
          retrieved_segment_count: retrieval.segments.length,
          best_vector_similarity: retrieval.bestVectorSimilarity,
          fts_match_count: retrieval.ftsMatchCount,
          layer1_abstained: false,
          citations_valid: true,
          retry_attempted: false,
        },
      };
    }

    // Phase 3: Exactly ONE silent retry with internal validation feedback (never exposed to user)
    const retryOutput = await this.invokeLlm({
      question,
      evidence: numberedEvidence,
      strictRetry: true,
      retryFeedback: firstValidation.reasons.join('; '),
    });

    const retryValidation = validateCitations({
      caseId,
      llmOutput: retryOutput,
      segmentMap,
      indexedDocumentIds,
      formatLocation,
    });

    if (retryValidation.ok) {
      return {
        response: {
          turn_id: crypto.randomUUID(),
          status: retryValidation.status,
          answer_text: retryOutput.answer_text,
          uncertainty_notes: retryOutput.uncertainty_notes ?? null,
          citations: retryValidation.citations,
          excerpts: retryValidation.excerpts,
        },
        diagnostics: {
          retrieved_docs: retrievedDocs,
          retrieved_segment_count: retrieval.segments.length,
          best_vector_similarity: retrieval.bestVectorSimilarity,
          fts_match_count: retrieval.ftsMatchCount,
          layer1_abstained: false,
          citations_valid: true,
          retry_attempted: true,
        },
      };
    }

    // Safe abstention fallback after failed retry (never exposes internal retry/validation details)
    console.error(
      JSON.stringify({
        level: 'warn',
        error_id: 'ERR-09',
        case_id: caseId,
        reason: 'citation_validation_failed_after_retry',
      }),
    );

    return {
      response: {
        turn_id: crypto.randomUUID(),
        status: 'ABSTAINED',
        answer_text:
          'Response withheld because citations could not be verified against the uploaded case documents.',
        uncertainty_notes: 'Insufficient verified citation support.',
        citations: [],
        excerpts: [],
      },
      diagnostics: {
        retrieved_docs: retrievedDocs,
        retrieved_segment_count: retrieval.segments.length,
        best_vector_similarity: retrieval.bestVectorSimilarity,
        fts_match_count: retrieval.ftsMatchCount,
        layer1_abstained: false,
        citations_valid: false,
        retry_attempted: true,
      },
    };
  }
}
