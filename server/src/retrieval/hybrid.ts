import { estimateTokens } from '../ingestion/chunker.js';

export interface SegmentMetadata {
  segment_id: string;
  case_id: string;
  document_id: string;
  filename: string;
  chunk_index: number;
  content: string;
  page_number: number | null;
  line_start: number | null;
  line_end: number | null;
  char_start: number;
  char_end: number;
}

export interface VectorCandidate extends SegmentMetadata {
  similarity: number;
}

export interface FtsCandidate extends SegmentMetadata {
  fts_rank: number;
}

export interface HybridSegment extends SegmentMetadata {
  vectorSimilarity: number | null;
  ftsRank: number | null;
  rrfScore: number;
}

export interface HybridRetrievalResult {
  segments: HybridSegment[];
  bestVectorSimilarity: number;
  ftsMatchCount: number;
  vectorMatchCount: number;
}

export interface RrfOptions {
  topK: number;
  rrfK: number;
  tokenBudget: number;
}

/**
 * Conservative English stop-word list for stripping conversational filler from
 * investigative questions while keeping forensic tokens (IDs, timestamps, IPs,
 * error codes, names, and locations) intact.
 */
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'by', 'can', 'could',
  'did', 'do', 'does', 'for', 'from', 'had', 'has', 'have', 'he', 'her', 'his',
  'how', 'in', 'into', 'is', 'it', 'its', 'me', 'of', 'on', 'or', 'our', 'she',
  'should', 'some', 'that', 'the', 'their', 'them', 'there', 'these', 'they',
  'this', 'to', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who',
  'whom', 'why', 'will', 'with', 'would', 'you', 'your',
]);

const MAX_FTS_TERMS = 12;

/**
 * Builds a safe, forensic-aware query string for PostgreSQL `websearch_to_tsquery('simple', $2)`.
 *
 * Tokenizer notes for PostgreSQL `'simple'` configuration:
 * - No stemming is applied (exact token matching, lowercased).
 * - Compound tokens with punctuation (`22:14:09`, `ERR_5042`, `Badge #4418`) are split by
 *   Postgres into adjacent lexemes (`22`, `14`, `09`; `err`, `5042`; `4418`), whereas IPv4
 *   addresses (`192.168.1.44`) are tokenized as host tokens.
 * - Wrapping tokens that contain internal punctuation (`:`, `_`, `-`, `.`) in double quotes
 *   tells `websearch_to_tsquery` to match those lexemes in exact adjacent phrase order
 *   (e.g., `"22:14:09"` -> `'22' <-> '14' <-> '09'`), preventing noisy matches on isolated numbers.
 * - Remaining unique terms are joined with `OR` so conversational questions still match concise
 *   log lines, while `ts_rank` naturally ranks segments matching more query terms higher.
 *
 * Returns `null` if no meaningful search terms exist (safe empty-query guard).
 */
export function buildFtsQuery(question: string): string | null {
  const cleaned = question.replace(/["'()[\]{}?!,;]+/g, ' ').trim();
  if (!cleaned) return null;

  const rawTokens = cleaned.split(/\s+/);
  const terms: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawTokens) {
    // Strip leading '#' (e.g., "#4418" -> "4418") and trailing/leading punctuation
    const token = raw.replace(/^[#.:_-]+|[#.:_-]+$/g, '');
    if (!token) continue;

    const lower = token.toLowerCase();
    const hasDigit = /\d/.test(lower);

    // Keep numeric/forensic tokens even if 2 chars; otherwise require >= 2 chars and non-stopword
    if (!hasDigit && (lower.length < 2 || STOP_WORDS.has(lower))) {
      continue;
    }
    if (seen.has(lower)) continue;
    seen.add(lower);

    // Quote tokens containing internal separators (timestamps, error codes, IPs, hyphenated IDs)
    // so websearch_to_tsquery treats them as exact adjacent phrase/host matches.
    const needsPhraseQuote = /[:_.-]/.test(lower);
    terms.push(needsPhraseQuote ? `"${lower}"` : lower);

    if (terms.length >= MAX_FTS_TERMS) break;
  }

  if (terms.length === 0) return null;
  return terms.join(' OR ');
}

/**
 * Normalizes text for lightweight same-document near-duplicate detection.
 */
function normalizeForDedupe(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function isSameDocNearDuplicate(
  candidate: HybridSegment,
  selected: HybridSegment[],
): boolean {
  const normCand = normalizeForDedupe(candidate.content);
  if (normCand.length === 0) return true;

  for (const existing of selected) {
    // Safeguard: NEVER suppress similar passages from DIFFERENT documents
    if (existing.document_id !== candidate.document_id) continue;

    const normExist = normalizeForDedupe(existing.content);
    if (normCand === normExist) return true;

    // Check high substring overlap (e.g., overlapping adjacent chunk from same file)
    const shorter = normCand.length <= normExist.length ? normCand : normExist;
    const longer = normCand.length <= normExist.length ? normExist : normCand;
    if (shorter.length >= 40 && longer.includes(shorter)) {
      return true;
    }
  }
  return false;
}

/**
 * Merges vector search candidates and full-text search candidates using Reciprocal Rank Fusion:
 *   RRF(d) = 1 / (rrfK + rank_vec) + 1 / (rrfK + rank_fts)
 *
 * Preserves raw `bestVectorSimilarity` and `ftsMatchCount` separately for Amendment A1
 * Layer-1 abstention (never thresholding on `rrfScore`).
 */
export function fuseWithRrf(
  vectorCandidates: VectorCandidate[],
  ftsCandidates: FtsCandidate[],
  opts: RrfOptions,
): HybridRetrievalResult {
  const rrfK = Math.max(1, opts.rrfK);
  const byId = new Map<string, HybridSegment>();

  let bestVectorSimilarity = 0;
  for (let i = 0; i < vectorCandidates.length; i += 1) {
    const row = vectorCandidates[i];
    if (row.similarity > bestVectorSimilarity) {
      bestVectorSimilarity = row.similarity;
    }
    const contribution = 1 / (rrfK + (i + 1));
    const existing = byId.get(row.segment_id);
    if (existing) {
      existing.vectorSimilarity = Math.max(existing.vectorSimilarity ?? -1, row.similarity);
      existing.rrfScore += contribution;
    } else {
      byId.set(row.segment_id, {
        segment_id: row.segment_id,
        case_id: row.case_id,
        document_id: row.document_id,
        filename: row.filename,
        chunk_index: row.chunk_index,
        content: row.content,
        page_number: row.page_number,
        line_start: row.line_start,
        line_end: row.line_end,
        char_start: row.char_start,
        char_end: row.char_end,
        vectorSimilarity: row.similarity,
        ftsRank: null,
        rrfScore: contribution,
      });
    }
  }

  for (let i = 0; i < ftsCandidates.length; i += 1) {
    const row = ftsCandidates[i];
    const contribution = 1 / (rrfK + (i + 1));
    const existing = byId.get(row.segment_id);
    if (existing) {
      existing.ftsRank = Math.max(existing.ftsRank ?? 0, row.fts_rank);
      existing.rrfScore += contribution;
    } else {
      byId.set(row.segment_id, {
        segment_id: row.segment_id,
        case_id: row.case_id,
        document_id: row.document_id,
        filename: row.filename,
        chunk_index: row.chunk_index,
        content: row.content,
        page_number: row.page_number,
        line_start: row.line_start,
        line_end: row.line_end,
        char_start: row.char_start,
        char_end: row.char_end,
        vectorSimilarity: null,
        ftsRank: row.fts_rank,
        rrfScore: contribution,
      });
    }
  }

  // Deterministic tie-breaking: rrfScore desc, then vectorSimilarity desc, then segment_id asc
  const ranked = [...byId.values()].sort((a, b) => {
    if (b.rrfScore !== a.rrfScore) return b.rrfScore - a.rrfScore;
    const simDiff = (b.vectorSimilarity ?? -1) - (a.vectorSimilarity ?? -1);
    if (simDiff !== 0) return simDiff;
    return a.segment_id.localeCompare(b.segment_id);
  });

  const selected: HybridSegment[] = [];
  let tokenTotal = 0;

  for (const cand of ranked) {
    if (selected.length >= opts.topK) break;
    if (isSameDocNearDuplicate(cand, selected)) continue;

    const tokens = estimateTokens(cand.content);
    // Always preserve at least the top-ranked passage even if it exceeds tokenBudget
    if (selected.length > 0 && tokenTotal + tokens > opts.tokenBudget) {
      continue;
    }
    selected.push(cand);
    tokenTotal += tokens;
  }

  return {
    segments: selected,
    bestVectorSimilarity,
    ftsMatchCount: ftsCandidates.length,
    vectorMatchCount: vectorCandidates.length,
  };
}

/**
 * Amendment A1 Layer-1 Abstention Gate:
 * Abstain before calling the LLM ONLY when BOTH conditions hold:
 *  - best vector cosine similarity < vectorMinSim
 *  - full-text search returned zero matches
 * (Or when zero candidate segments exist at all.)
 */
export function shouldAbstainLayer1(
  result: Pick<HybridRetrievalResult, 'segments' | 'bestVectorSimilarity' | 'ftsMatchCount'>,
  vectorMinSim: number,
): boolean {
  if (result.segments.length === 0) return true;
  return result.bestVectorSimilarity < vectorMinSim && result.ftsMatchCount === 0;
}
