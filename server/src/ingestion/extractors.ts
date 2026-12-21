import fs from 'node:fs/promises';
import path from 'node:path';

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export type ExtractedDocument =
  | {
      kind: 'pdf';
      pageCount: number;
      pages: ExtractedPage[];
    }
  | {
      kind: 'markdown' | 'text';
      text: string;
    };

export class ExtractionError extends Error {
  constructor(
    public readonly errorId: 'ERR-03' | 'ERR-04',
    message: string,
  ) {
    super(message);
    this.name = 'ExtractionError';
  }
}

interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
}

/**
 * Extracts selectable text page-by-page from a PDF using `pdfjs-dist` legacy Node build.
 * Distinguishes:
 * - Password-protected / encrypted PDF -> ERR-03
 * - Corrupted / malformed PDF -> ERR-03
 * - Scanned / image-only PDF (< 10 non-whitespace chars) -> ERR-04
 */
export async function extractPdfPages(
  buffer: Buffer,
  timeoutMs = 25000,
): Promise<{ pageCount: number; pages: ExtractedPage[] }> {
  // Dynamic import of pdfjs-dist legacy build (native Node ESM, no browser canvas required)
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ExtractionError('ERR-03', 'PDF parsing timed out (malformed or overly complex PDF).'));
    }, timeoutMs);
  });

  let pdfDoc: Awaited<typeof loadingTask.promise> | null = null;
  try {
    pdfDoc = await Promise.race([loadingTask.promise, timeoutPromise]);
    const pageCount = pdfDoc.numPages;
    const pages: ExtractedPage[] = [];
    let nonWhitespaceTotal = 0;

    for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();

      let pageText = '';
      for (const rawItem of textContent.items) {
        const item = rawItem as PdfTextItem;
        if (typeof item.str !== 'string') continue;
        pageText += item.str;
        pageText += item.hasEOL ? '\n' : ' ';
      }

      const cleaned = pageText
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      nonWhitespaceTotal += cleaned.replace(/\s+/g, '').length;
      if (cleaned.length > 0) {
        pages.push({ pageNumber: pageNum, text: cleaned });
      }
    }

    if (nonWhitespaceTotal < 10) {
      throw new ExtractionError(
        'ERR-04',
        'No selectable text found. Scanned image PDFs are not supported in MVP.',
      );
    }

    return { pageCount, pages };
  } catch (err) {
    if (err instanceof ExtractionError) {
      throw err;
    }
    const name = err instanceof Error ? err.name : '';
    const msg = err instanceof Error ? err.message : '';
    if (name === 'PasswordException' || /password|encrypted/i.test(msg)) {
      throw new ExtractionError(
        'ERR-03',
        'Could not read text from this file (password-protected PDF).',
      );
    }
    throw new ExtractionError(
      'ERR-03',
      'Could not read text from this file (corrupted or malformed PDF).',
    );
  } finally {
    if (timer) clearTimeout(timer);
    await loadingTask.destroy().catch(() => undefined);
  }
}

export async function extractDocumentFromBuffer(
  buffer: Buffer,
  filename: string,
  timeoutMs = 25000,
): Promise<ExtractedDocument> {
  const ext = path.extname(filename).toLowerCase();

  if (ext === '.pdf') {
    const { pageCount, pages } = await extractPdfPages(buffer, timeoutMs);
    return { kind: 'pdf', pageCount, pages };
  }

  const rawText = buffer.toString('utf8');
  const trimmedLen = rawText.replace(/\s+/g, '').length;
  if (trimmedLen < 10) {
    throw new ExtractionError('ERR-04', 'File contains insufficient extractable text.');
  }

  if (ext === '.md') {
    return { kind: 'markdown', text: rawText };
  }
  return { kind: 'text', text: rawText };
}

export async function extractDocumentFromFile(
  filePath: string,
  filename: string,
  timeoutMs = 25000,
): Promise<ExtractedDocument> {
  const buffer = await fs.readFile(filePath);
  return extractDocumentFromBuffer(buffer, filename, timeoutMs);
}
