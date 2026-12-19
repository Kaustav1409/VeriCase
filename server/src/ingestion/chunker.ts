import type { ExtractedPage } from './extractors.js';

export interface TextChunk {
  chunkIndex: number;
  content: string;
  pageNumber: number | null;
  lineStart: number | null;
  lineEnd: number | null;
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
 * Used for `.txt` and `.log` files (Amendment A4: ~150-400 tokens).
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

interface ParagraphBlock {
  text: string;
  lineStart: number;
  lineEnd: number;
  charStart: number;
  charEnd: number;
  tokens: number;
}

function splitIntoParagraphs(text: string): ParagraphBlock[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: ParagraphBlock[] = [];

  let cursor = 0;
  let blockLines: string[] = [];
  let blockLineStart = 1;
  let blockCharStart = 0;
  let blockCharEnd = 0;

  const flush = (lineEnd: number) => {
    const joined = blockLines.join('\n').trim();
    if (joined.length > 0) {
      blocks.push({
        text: joined,
        lineStart: blockLineStart,
        lineEnd,
        charStart: blockCharStart,
        charEnd: blockCharEnd,
        tokens: estimateTokens(joined),
      });
    }
    blockLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineStartChar = cursor;
    const lineEndChar = cursor + line.length;
    cursor = lineEndChar + 1;

    if (line.trim().length === 0) {
      if (blockLines.length > 0) {
        flush(i); // previous non-empty line (1-indexed)
      }
      continue;
    }

    if (blockLines.length === 0) {
      blockLineStart = i + 1;
      blockCharStart = lineStartChar;
    }
    blockLines.push(line);
    blockCharEnd = lineEndChar;
  }

  if (blockLines.length > 0) {
    flush(lines.length);
  }

  return blocks;
}

/**
 * Splits Markdown documents on paragraph boundaries into ~400-800 token chunks
 * with 10-20% overlap, preserving 1-indexed line_start/line_end and char offsets (Amendment A4).
 */
export function chunkMarkdown(rawText: string, opts: ChunkOptions): TextChunk[] {
  const blocks = splitIntoParagraphs(rawText);
  if (blocks.length === 0) return [];

  const chunks: TextChunk[] = [];
  const maxTokens = Math.max(100, opts.maxTokens);
  const overlapTokens = Math.floor(maxTokens * opts.overlapRatio);

  let startIdx = 0;
  while (startIdx < blocks.length) {
    let endIdx = startIdx;
    let tokenSum = 0;
    while (endIdx < blocks.length) {
      if (endIdx > startIdx && tokenSum + blocks[endIdx].tokens > maxTokens) {
        break;
      }
      tokenSum += blocks[endIdx].tokens;
      endIdx += 1;
    }

    const slice = blocks.slice(startIdx, endIdx);
    const content = slice.map((b) => b.text).join('\n\n').trim();
    if (content.length > 0) {
      chunks.push({
        chunkIndex: chunks.length,
        content,
        pageNumber: null,
        lineStart: slice[0].lineStart,
        lineEnd: slice[slice.length - 1].lineEnd,
        charStart: slice[0].charStart,
        charEnd: slice[slice.length - 1].charEnd,
      });
    }

    if (endIdx >= blocks.length) break;

    let overlapAcc = 0;
    let nextStart = endIdx;
    while (nextStart > startIdx + 1 && overlapAcc < overlapTokens) {
      nextStart -= 1;
      overlapAcc += blocks[nextStart].tokens;
    }
    startIdx = nextStart > startIdx ? nextStart : endIdx;
  }

  return chunks;
}

/**
 * Splits extracted PDF pages on paragraph boundaries while strictly preserving
 * 1-indexed `pageNumber` provenance and per-page character offsets (Amendment A4, FR-05, FR-21).
 */
export function chunkPdfPages(pages: ExtractedPage[], opts: ChunkOptions): TextChunk[] {
  const chunks: TextChunk[] = [];
  const maxTokens = Math.max(100, opts.maxTokens);
  const overlapTokens = Math.floor(maxTokens * opts.overlapRatio);

  for (const page of pages) {
    const blocks = splitIntoParagraphs(page.text);
    if (blocks.length === 0) continue;

    let startIdx = 0;
    while (startIdx < blocks.length) {
      let endIdx = startIdx;
      let tokenSum = 0;
      while (endIdx < blocks.length) {
        if (endIdx > startIdx && tokenSum + blocks[endIdx].tokens > maxTokens) {
          break;
        }
        tokenSum += blocks[endIdx].tokens;
        endIdx += 1;
      }

      const slice = blocks.slice(startIdx, endIdx);
      const content = slice.map((b) => b.text).join('\n\n').trim();
      if (content.length > 0) {
        chunks.push({
          chunkIndex: chunks.length,
          content,
          pageNumber: page.pageNumber,
          lineStart: null,
          lineEnd: null,
          charStart: slice[0].charStart,
          charEnd: slice[slice.length - 1].charEnd,
        });
      }

      if (endIdx >= blocks.length) break;

      let overlapAcc = 0;
      let nextStart = endIdx;
      while (nextStart > startIdx + 1 && overlapAcc < overlapTokens) {
        nextStart -= 1;
        overlapAcc += blocks[nextStart].tokens;
      }
      startIdx = nextStart > startIdx ? nextStart : endIdx;
    }
  }

  return chunks;
}
