export interface VerifiedHighlight {
  verified: boolean;
  /** Exact slice from the stored source segment (never LLM-reconstructed text). */
  text: string | null;
  /** 0-indexed character start offset within `segmentContent` (inclusive). */
  start: number | null;
  /** 0-indexed character end offset within `segmentContent` (exclusive). */
  end: number | null;
}

/**
 * Normalizes whitespace to single spaces while building an index map back to the
 * original string's UTF-16 code-unit positions. Preserves punctuation and Unicode
 * characters verbatim.
 */
function normalizeWithIndexMap(input: string): { normalized: string; indexMap: number[] } {
  let normalized = '';
  const indexMap: number[] = [];
  let inWhitespace = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      if (normalized.length > 0 && !inWhitespace) {
        normalized += ' ';
        indexMap.push(i);
        inWhitespace = true;
      }
    } else {
      normalized += ch;
      indexMap.push(i);
      inWhitespace = false;
    }
  }

  // Trim trailing space if any
  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    indexMap.pop();
  }

  return { normalized, indexMap };
}

/**
 * FR-21 Sentence-Level Highlighting Verifier:
 * Checks whether `candidateSentence` is a real whitespace-normalized substring of
 * the stored verbatim `segmentContent`.
 *
 * - If verified, returns exact `[start, end)` offsets into the original `segmentContent`
 *   and slices the verified text directly from `segmentContent` (preserving original
 *   formatting, punctuation, whitespace, and Unicode).
 * - If missing, empty, altered, or fabricated, safely drops the highlight (`verified: false`).
 */
export function verifySupportingHighlight(
  segmentContent: string | null | undefined,
  candidateSentence: string | null | undefined,
): VerifiedHighlight {
  if (!segmentContent || !candidateSentence) {
    return { verified: false, text: null, start: null, end: null };
  }

  const { normalized: normSeg, indexMap } = normalizeWithIndexMap(segmentContent);
  const { normalized: normCand } = normalizeWithIndexMap(candidateSentence);

  if (normSeg.length === 0 || normCand.length === 0) {
    return { verified: false, text: null, start: null, end: null };
  }

  // Exact case-sensitive match first; fall back to case-insensitive Unicode match
  let matchIdx = normSeg.indexOf(normCand);
  if (matchIdx === -1) {
    const lowerSeg = normSeg.toLowerCase();
    const lowerCand = normCand.toLowerCase();
    // Only use case-insensitive match when string lengths remain aligned
    if (lowerSeg.length === normSeg.length && lowerCand.length === normCand.length) {
      matchIdx = lowerSeg.indexOf(lowerCand);
    }
  }

  if (matchIdx === -1) {
    return { verified: false, text: null, start: null, end: null };
  }

  const origStart = indexMap[matchIdx];
  const lastNormIdx = matchIdx + normCand.length - 1;
  if (origStart === undefined || indexMap[lastNormIdx] === undefined) {
    return { verified: false, text: null, start: null, end: null };
  }

  const origEnd = indexMap[lastNormIdx] + 1;
  if (origStart < 0 || origEnd > segmentContent.length || origStart >= origEnd) {
    return { verified: false, text: null, start: null, end: null };
  }

  return {
    verified: true,
    text: segmentContent.slice(origStart, origEnd),
    start: origStart,
    end: origEnd,
  };
}
