export interface HighlightedSlices {
  hasHighlight: boolean;
  before: string;
  highlighted: string;
  after: string;
}

/**
 * FR-21 Safe Excerpt Slicer:
 * Uses ONLY backend-verified `highlight_start` and `highlight_end` offsets against
 * the stored verbatim `content`. Never searches or reconstructs LLM text on the client.
 * If offsets are null, out-of-bounds, or invalid, safely returns full verbatim text unhighlighted.
 */
export function sliceHighlightedText(
  content: string,
  highlightStart: number | null | undefined,
  highlightEnd: number | null | undefined,
): HighlightedSlices {
  if (
    typeof content !== 'string' ||
    content.length === 0 ||
    typeof highlightStart !== 'number' ||
    typeof highlightEnd !== 'number' ||
    !Number.isInteger(highlightStart) ||
    !Number.isInteger(highlightEnd) ||
    highlightStart < 0 ||
    highlightEnd > content.length ||
    highlightStart >= highlightEnd
  ) {
    return {
      hasHighlight: false,
      before: content ?? '',
      highlighted: '',
      after: '',
    };
  }

  return {
    hasHighlight: true,
    before: content.slice(0, highlightStart),
    highlighted: content.slice(highlightStart, highlightEnd),
    after: content.slice(highlightEnd),
  };
}
