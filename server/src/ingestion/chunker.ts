export interface TextChunk {
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  lineStart: number;
  lineEnd: number;
  charStart: number;
  charEnd: number;
}

export interface ChunkOptions {
  maxTokens: number;
  overlapRatio: number;
}

/**
 * Rough token estimator (~4 chars per token) keeping chunking fast and dependency-free.
 */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/**
 * Splits plain text / log content strictly on line boundaries (never mid-line),
 * preserving 1-indexed line_start, line_end, and char_start/char_end offsets.
 * Skips empty or whitespace-only chunks.
 */
export function chunkPlainText(rawText: string, opts: ChunkOptions): TextChunk[] {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  interface LineSpan {
    lineNum: number;
    text: string;
    charStart: number;
    charEnd: number;
    tokens: number;
  }

  const spans: LineSpan[] = [];
  let cursor = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i];
    const charStart = cursor;
    const charEnd = cursor + text.length;
    cursor = charEnd + 1; // +1 for '\n'
    spans.push({
      lineNum: i + 1,
      text,
      charStart,
      charEnd,
      tokens: estimateTokens(text),
    });
  }

  const chunks: TextChunk[] = [];
  const maxTokens = Math.max(50, opts.maxTokens);
  const overlapTokens = Math.floor(maxTokens * opts.overlapRatio);

  let startIdx = 0;
  while (startIdx < spans.length) {
    // Advance past leading blank lines
    while (startIdx < spans.length && spans[startIdx].text.trim().length === 0) {
      startIdx += 1;
    }
    if (startIdx >= spans.length) break;

    let endIdx = startIdx;
    let tokenSum = 0;
    while (endIdx < spans.length) {
      const nextTokens = spans[endIdx].tokens;
      if (endIdx > startIdx && tokenSum + nextTokens > maxTokens) {
        break;
      }
      tokenSum += nextTokens;
      endIdx += 1;
    }

    const slice = spans.slice(startIdx, endIdx);
    const content = slice.map((s) => s.text).join('\n').trim();
    if (content.length > 0) {
      chunks.push({
        chunkIndex: chunks.length,
        content,
        pageNumber: null,
        lineStart: slice[0].lineNum,
        lineEnd: slice[slice.length - 1].lineNum,
        charStart: slice[0].charStart,
        charEnd: slice[slice.length - 1].charEnd,
      });
    }

    if (endIdx >= spans.length) break;

    // Backtrack for overlap while guaranteeing forward progress
    let overlapAcc = 0;
    let nextStart = endIdx;
    while (nextStart > startIdx + 1 && overlapAcc < overlapTokens) {
      nextStart -= 1;
      overlapAcc += spans[nextStart].tokens;
    }
    startIdx = nextStart > startIdx ? nextStart : endIdx;
  }

  return chunks;
}
