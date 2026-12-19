import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';

export const ALLOWED_EXTENSIONS = new Set(['.pdf', '.txt', '.log', '.md']);

export type FileValidationResult =
  | {
      ok: true;
      safeFilename: string;
      extension: '.pdf' | '.txt' | '.log' | '.md';
      canonicalMime: string;
    }
  | {
      ok: false;
      safeFilename: string;
      errorId: 'ERR-01' | 'ERR-02';
      message: string;
    };

export function sanitizeFilename(raw: string): string {
  const base = path.basename(raw).replace(/\0/g, '').replace(/[^\w.\- ()]/g, '_').trim();
  return base.length > 0 ? base.slice(0, 200) : 'document.txt';
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Server-side file validation (PRD FR-03, SEC-01, SEC-02):
 * Never trusts extension or client-supplied MIME type alone.
 * - Verifies extension in {.pdf, .txt, .log, .md}
 * - Rejects 0-byte and oversized files (> maxFileSizeBytes)
 * - Uses `file-type` magic-byte inspection to require real PDF bytes for `.pdf`
 *   and reject disguised binaries (EXE, ZIP, PNG, PDF, etc.) renamed to `.txt`/`.log`/`.md`
 * - Validates strict UTF-8 decoding and rejects NUL bytes for text formats
 */
export async function validateUploadedFile(input: {
  originalname: string;
  size: number;
  buffer: Buffer;
  maxFileSizeBytes: number;
}): Promise<FileValidationResult> {
  const safeFilename = sanitizeFilename(input.originalname);
  const ext = path.extname(safeFilename).toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return {
      ok: false,
      safeFilename,
      errorId: 'ERR-01',
      message: 'Unsupported file type. Please upload .pdf, .txt, .log, or .md files.',
    };
  }

  if (input.size === 0 || input.buffer.length === 0) {
    return {
      ok: false,
      safeFilename,
      errorId: 'ERR-02',
      message: 'File is empty.',
    };
  }

  if (input.size > input.maxFileSizeBytes || input.buffer.length > input.maxFileSizeBytes) {
    const maxMb = Math.round(input.maxFileSizeBytes / (1024 * 1024));
    return {
      ok: false,
      safeFilename,
      errorId: 'ERR-02',
      message: `File exceeds the ${maxMb} MB limit.`,
    };
  }

  const detected = await fileTypeFromBuffer(input.buffer);

  if (ext === '.pdf') {
    if (!detected || detected.mime !== 'application/pdf') {
      return {
        ok: false,
        safeFilename,
        errorId: 'ERR-01',
        message: 'File content does not match a valid PDF document.',
      };
    }
    return {
      ok: true,
      safeFilename,
      extension: '.pdf',
      canonicalMime: 'application/pdf',
    };
  }

  // Plain-text formats (.txt, .log, .md): must NOT match a binary magic-byte signature
  if (detected !== undefined) {
    return {
      ok: false,
      safeFilename,
      errorId: 'ERR-01',
      message: `File content (${detected.mime}) does not match plain-text format ${ext}.`,
    };
  }

  // Reject binary NUL bytes
  if (input.buffer.includes(0)) {
    return {
      ok: false,
      safeFilename,
      errorId: 'ERR-01',
      message: 'File appears to contain binary data rather than plain UTF-8 text.',
    };
  }

  // Enforce valid UTF-8 encoding
  try {
    utf8Decoder.decode(input.buffer);
  } catch {
    return {
      ok: false,
      safeFilename,
      errorId: 'ERR-01',
      message: 'File is not valid UTF-8 text.',
    };
  }

  const mimeMap: Record<'.txt' | '.log' | '.md', string> = {
    '.txt': 'text/plain',
    '.log': 'text/plain',
    '.md': 'text/markdown',
  };

  return {
    ok: true,
    safeFilename,
    extension: ext as '.txt' | '.log' | '.md',
    canonicalMime: mimeMap[ext as '.txt' | '.log' | '.md'],
  };
}
