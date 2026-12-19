import crypto from 'node:crypto';
import type { AppConfig } from '../config.js';
import type { DocumentRepository } from '../documents/repository.js';
import type { EmbeddingProvider } from '../embedding-adapter/types.js';
import type { AnswerStatus, LlmProvider, NumberedEvidence } from '../llm-adapter/types.js';
import type { RetrievedSegment, RetrievalRepository } from '../retrieval/repository.js';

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

export function formatLocation(seg: Pick<RetrievedSegment, 'page_number' | 'line_start' | 'line_end' | 'chunk_index'>): string {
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
    private readonly retrievalRepo: RetrievalRepository,
    private readonly embedder: EmbeddingProvider,
    private readonly llm: LlmProvider,
    private readonly cfg: AppConfig,
  ) {}

  async ask(caseId: string, question: string): Promise<AskResponse> {
    const indexedCount = await this.docRepo.countIndexed(caseId);
    if (indexedCount === 0) {
      const err = new Error('Upload and index at least one document before asking questions.');
      (err as Error & { statusCode?: number; errorId?: string }).statusCode = 400;
      (err as Error & { statusCode?: number; errorId?: string }).errorId = 'ERR-10';
      throw err;
    }

    const queryVec = await this.embedder.embedQuery(question);
    const retrieved = await this.retrievalRepo.searchByVector(
      caseId,
      queryVec,
      this.cfg.retrievalTopK,
    );

    if (retrieved.length === 0) {
      return {
        turn_id: crypto.randomUUID(),
        status: 'ABSTAINED',
        answer_text: 'The uploaded case documents do not contain sufficient evidence to answer this question.',
        uncertainty_notes: 'No relevant passages were found in the indexed documents.',
        citations: [],
        excerpts: [],
      };
    }

    // Rule 2: LLM never sees DB IDs — build server-side map [1..K] -> segment
    const segmentMap = new Map<number, RetrievedSegment>();
    const numberedEvidence: NumberedEvidence[] = retrieved.map((seg, idx) => {
      const num = idx + 1;
      segmentMap.set(num, seg);
      return {
        citationNumber: num,
        filename: seg.filename,
        locationLabel: formatLocation(seg),
        content: seg.content,
      };
    });

    const llmOut = await this.llm.generateGroundedAnswer({
      question,
      evidence: numberedEvidence,
    });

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

    // Resolve cited numbers strictly through the server-side map for active caseId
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
        const err = new Error('Response withheld because citations could not be verified against case documents.');
        (err as Error & { statusCode?: number; errorId?: string }).statusCode = 422;
        (err as Error & { statusCode?: number; errorId?: string }).errorId = 'ERR-09';
        throw err;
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
        relevance_score: seg.similarity,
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
      const err = new Error('Response withheld because citations could not be verified against case documents.');
      (err as Error & { statusCode?: number; errorId?: string }).statusCode = 422;
      (err as Error & { statusCode?: number; errorId?: string }).errorId = 'ERR-09';
      throw err;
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
