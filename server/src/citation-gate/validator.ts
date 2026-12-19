import type { AnswerStatus, LlmAnswerOutput } from '../llm-adapter/types.js';
import type { HybridSegment } from '../retrieval/hybrid.js';
import { verifySupportingHighlight } from './highlight.js';

export interface ValidatedCitation {
  citation_number: number;
  segment_id: string;
  document_id: string;
  filename: string;
  page_number: number | null;
  line_start: number | null;
  line_end: number | null;
  relevance_score: number;
  supporting_sentence: string | null;
  highlight_start: number | null;
  highlight_end: number | null;
}

export interface ValidatedExcerpt {
  citation_number: number;
  segment_id: string;
  document_id: string;
  filename: string;
  location: string;
  content: string;
  supporting_sentence: string | null;
  highlight_start: number | null;
  highlight_end: number | null;
}

export type CitationValidationResult =
  | {
      ok: true;
      status: AnswerStatus;
      citations: ValidatedCitation[];
      excerpts: ValidatedExcerpt[];
      droppedHighlights: number;
    }
  | {
      ok: false;
      reasons: string[];
    };

export interface ValidateCitationsInput {
  caseId: string;
  llmOutput: LlmAnswerOutput;
  segmentMap: Map<number, HybridSegment>;
  /** Optional set of currently INDEXED document IDs for extra availability check. */
  indexedDocumentIds?: Set<string>;
  formatLocation: (
    seg: Pick<HybridSegment, 'page_number' | 'line_start' | 'line_end' | 'chunk_index'>,
  ) => string;
}

const CLAIM_STOP_WORDS = new Set([
  'according', 'after', 'also', 'and', 'are', 'before', 'between', 'both', 'but',
  'case', 'cited', 'document', 'documents', 'does', 'during', 'evidence', 'file',
  'files', 'for', 'from', 'has', 'have', 'however', 'indicates', 'log', 'logs',
  'not', 'only', 'records', 'report', 'reports', 'says', 'shows', 'states', 'that',
  'the', 'their', 'there', 'these', 'they', 'this', 'uploaded', 'was', 'were',
  'which', 'while', 'with',
]);

function extractContentTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\[[0-9]+\]/g, ' ')
    .replace(/[^a-z0-9#.:_-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[#.:_-]+|[#.:_-]+$/g, ''))
    .filter((t) => (/\d/.test(t) ? t.length >= 2 : t.length >= 4 && !CLAIM_STOP_WORDS.has(t)));
}

/**
 * Extracts all inline citation markers like [1], [2] from answer prose.
 */
export function extractInlineCitationNumbers(answerText: string): number[] {
  const nums: number[] = [];
  const regex = /\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(answerText)) !== null) {
    nums.push(Number(match[1]));
  }
  return Array.from(new Set(nums));
}

/**
 * Deterministic Citation Validation Gate (PRD FR-11, FR-21, Amendment A7):
 * - Verifies every cited number (both `cited_numbers` and inline `[n]` markers) exists
 *   in the active query's server-side `[1..K]` map.
 * - Verifies every cited segment belongs to the active `caseId` and an indexed document.
 * - Verifies every cited segment has non-empty stored verbatim source text.
 * - Requires >= 1 valid citation for any non-ABSTAINED answer.
 * - Checks that answer claims share meaningful factual overlap with cited evidence.
 * - Verifies FR-21 `supporting_sentences` against stored verbatim text (dropping unverified
 *   highlights safely while preserving the full verbatim excerpt).
 */
export function validateCitations(input: ValidateCitationsInput): CitationValidationResult {
  const { caseId, llmOutput, segmentMap, indexedDocumentIds, formatLocation } = input;

  if (llmOutput.status === 'ABSTAINED') {
    return {
      ok: true,
      status: 'ABSTAINED',
      citations: [],
      excerpts: [],
      droppedHighlights: 0,
    };
  }

  const reasons: string[] = [];

  // Combine cited_numbers and any inline [n] markers in answer_text so nothing sneaks through
  const inlineNums = extractInlineCitationNumbers(llmOutput.answer_text);
  const allReferencedNums = Array.from(new Set([...llmOutput.cited_numbers, ...inlineNums]));

  if (llmOutput.cited_numbers.length === 0) {
    reasons.push('Non-ABSTAINED answer must include at least one valid citation in cited_numbers.');
  }

  // Validate any supporting_sentences citation_number references exist in map
  const sentenceByNum = new Map<number, string>();
  for (const item of llmOutput.supporting_sentences) {
    if (!Number.isInteger(item.citation_number) || !segmentMap.has(item.citation_number)) {
      reasons.push(`Supporting sentence references unknown citation [${item.citation_number}].`);
      continue;
    }
    sentenceByNum.set(item.citation_number, item.sentence);
  }

  const resolvedSegments: Array<{ num: number; seg: HybridSegment }> = [];
  for (const num of allReferencedNums) {
    if (!Number.isInteger(num) || num <= 0) {
      reasons.push(`Invalid citation identifier [${num}].`);
      continue;
    }
    const seg = segmentMap.get(num);
    if (!seg) {
      reasons.push(`Citation [${num}] does not exist in the retrieved evidence set.`);
      continue;
    }
    if (seg.case_id !== caseId) {
      reasons.push(`Citation [${num}] does not belong to the active case.`);
      continue;
    }
    if (indexedDocumentIds && !indexedDocumentIds.has(seg.document_id)) {
      reasons.push(`Citation [${num}] references a document that is not indexed or available.`);
      continue;
    }
    if (!seg.content || seg.content.trim().length === 0) {
      reasons.push(`Citation [${num}] references an empty stored source segment.`);
      continue;
    }
    resolvedSegments.push({ num, seg });
  }

  if (reasons.length > 0) {
    return { ok: false, reasons };
  }

  // Verify answer claims have factual grounding overlap with the cited segments
  const citedCorpus = resolvedSegments.map((r) => r.seg.content).join('\n').toLowerCase();
  const answerTokens = extractContentTokens(llmOutput.answer_text);
  if (answerTokens.length > 0) {
    const supportedCount = answerTokens.filter((tok) => citedCorpus.includes(tok)).length;
    if (supportedCount === 0) {
      return {
        ok: false,
        reasons: ['Answer claims are not supported by the cited evidence passages.'],
      };
    }
  }

  // Build validated citations & verbatim excerpts with FR-21 verified sentence highlighting
  const citations: ValidatedCitation[] = [];
  const excerpts: ValidatedExcerpt[] = [];
  let droppedHighlights = 0;

  for (const { num, seg } of resolvedSegments) {
    const proposedSentence = sentenceByNum.get(num) ?? null;
    const hl = verifySupportingHighlight(seg.content, proposedSentence);
    if (proposedSentence && !hl.verified) {
      droppedHighlights += 1;
    }

    citations.push({
      citation_number: num,
      segment_id: seg.segment_id,
      document_id: seg.document_id,
      filename: seg.filename,
      page_number: seg.page_number,
      line_start: seg.line_start,
      line_end: seg.line_end,
      relevance_score: seg.vectorSimilarity ?? seg.rrfScore,
      supporting_sentence: hl.verified ? hl.text : null,
      highlight_start: hl.start,
      highlight_end: hl.end,
    });

    excerpts.push({
      citation_number: num,
      segment_id: seg.segment_id,
      document_id: seg.document_id,
      filename: seg.filename,
      location: formatLocation(seg),
      content: seg.content,
      supporting_sentence: hl.verified ? hl.text : null,
      highlight_start: hl.start,
      highlight_end: hl.end,
    });
  }

  return {
    ok: true,
    status: llmOutput.status,
    citations,
    excerpts,
    droppedHighlights,
  };
}
