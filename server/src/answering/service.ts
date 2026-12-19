import crypto from 'node:crypto';
import { ZodError } from 'zod';
import type { AppConfig } from '../config.js';
import type { DocumentRepository } from '../documents/repository.js';
import type { AnswerStatus, LlmProvider, NumberedEvidence } from '../llm-adapter/types.js';
import {
  shouldAbstainLayer1,
  type HybridRetrievalResult,
  type HybridSegment,
} from '../retrieval/hybrid.js';
import type { HybridRetrievalService } from '../retrieval/service.js';

export interface CitationItem {
  citation_number: number;
  segment_id: string;
  document_id: string;
  filename: string;
  page_number: number | null;
  line_start: number | null;
  line_end: number | null;
  relevance_score: number;
  supporting_sentence: string | null;
}

export interface ExcerptItem {
  citation_number: number;
  segment_id: string;
  document_id: string;
  filename: string;
  location: string;
  content: string;
  supporting_sentence: string | null;
}

export interface AskResponse {
  turn_id: string;
  status: AnswerStatus;
  answer_text: string;
  uncertainty_notes: string | null;
  citations: CitationItem[];
  excerpts: ExcerptItem[];
}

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
    private readonly docRepo: DocumentRepository,
    private readonly hybridRetrieval: HybridRetrievalService,
    private readonly llm: LlmProvider,
    private readonly cfg: AppConfig,
  ) {}

  async ask(caseId: string, question: string): Promise<AskResponse> {
    const indexedCount = await this.docRepo.countIndexed(caseId);
    if (indexedCount === 0) {
      throw makeAppError(
        'Upload and index at least one document before asking questions.',
        400,
        'ERR-10',
      );
    }

    let retrieval: HybridRetrievalResult;
    try {
      retrieval = await this.hybridRetrieval.retrieve(caseId, question);
    } catch {
      throw makeAppError(
        'Unable to search case evidence right now. Please try again.',
        503,
        'ERR-06',
      );
    }

    // Amendment A1 Layer-1 Abstention Gate (pre-LLM):
    // Abstain ONLY when bestVectorSimilarity < VECTOR_MIN_SIM AND ftsMatchCount === 0 (or 0 segments).
    if (shouldAbstainLayer1(retrieval, this.cfg.vectorMinSim)) {
      return {
        turn_id: crypto.randomUUID(),
        status: 'ABSTAINED',
        answer_text:
          'The uploaded case documents do not contain sufficient evidence to answer this question.',
        uncertainty_notes:
          'No sufficiently relevant passages or matching forensic terms were found in the indexed case documents.',
        citations: [],
        excerpts: [],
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

    let llmOut;
    try {
      llmOut = await this.llm.generateGroundedAnswer({
        question,
        evidence: numberedEvidence,
      });
    } catch (err) {
      if (err instanceof ZodError || err instanceof SyntaxError) {
        throw makeAppError(
          'The AI returned an improperly formatted response and was blocked for safety. Please retry.',
          502,
          'ERR-08',
        );
      }
      throw makeAppError(
        'AI response service is temporarily unavailable. Please try again shortly.',
        503,
        'ERR-07',
      );
    }

    // Layer-2 Abstention: retrieved passages were on-topic but lacked the specific fact asked
    if (llmOut.status === 'ABSTAINED') {
      return {
        turn_id: crypto.randomUUID(),
        status: 'ABSTAINED',
        answer_text: llmOut.answer_text,
        uncertainty_notes: llmOut.uncertainty_notes ?? null,
        citations: [],
        excerpts: [],
      };
    }

    // Server-side citation verification against active [1..K] map and caseId
    const uniqueNums = Array.from(new Set(llmOut.cited_numbers));
    const sentenceByNum = new Map<number, string>();
    for (const s of llmOut.supporting_sentences) {
      sentenceByNum.set(s.citation_number, s.sentence);
    }

    const citations: CitationItem[] = [];
    const excerpts: ExcerptItem[] = [];

    for (const num of uniqueNums) {
      const seg = segmentMap.get(num);
      if (!seg || seg.case_id !== caseId) {
        throw makeAppError(
          'Response withheld because citations could not be verified against case documents.',
          422,
          'ERR-09',
        );
      }
      const supporting = sentenceByNum.get(num) ?? null;
      citations.push({
        citation_number: num,
        segment_id: seg.segment_id,
        document_id: seg.document_id,
        filename: seg.filename,
        page_number: seg.page_number,
        line_start: seg.line_start,
        line_end: seg.line_end,
        relevance_score: seg.vectorSimilarity ?? seg.rrfScore,
        supporting_sentence: supporting,
      });
      excerpts.push({
        citation_number: num,
        segment_id: seg.segment_id,
        document_id: seg.document_id,
        filename: seg.filename,
        location: formatLocation(seg),
        content: seg.content,
        supporting_sentence: supporting,
      });
    }

    if (citations.length === 0) {
      throw makeAppError(
        'Response withheld because citations could not be verified against case documents.',
        422,
        'ERR-09',
      );
    }

    return {
      turn_id: crypto.randomUUID(),
      status: llmOut.status,
      answer_text: llmOut.answer_text,
      uncertainty_notes: llmOut.uncertainty_notes ?? null,
      citations,
      excerpts,
    };
  }
}
