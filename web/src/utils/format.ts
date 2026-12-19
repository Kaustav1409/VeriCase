export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file (PRD FR-03)
export const MAX_CASE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per case (PRD FR-03)
export const MAX_FILES_PER_BATCH = 20;
export const ALLOWED_EXTENSIONS = ['.pdf', '.txt', '.log', '.md'] as const;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function preValidateUploadFiles(files: File[]): {
  valid: File[];
  rejected: Array<{ filename: string; error_id: string; message: string }>;
} {
  const valid: File[] = [];
  const rejected: Array<{ filename: string; error_id: string; message: string }> = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (i >= MAX_FILES_PER_BATCH) {
      rejected.push({
        filename: file.name,
        error_id: 'ERR-02',
        message: `Batch limit of ${MAX_FILES_PER_BATCH} files exceeded.`,
      });
      continue;
    }

    const dotIdx = file.name.lastIndexOf('.');
    const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
    if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
      rejected.push({
        filename: file.name,
        error_id: 'ERR-01',
        message: 'Unsupported file type. Allowed: .pdf, .txt, .log, .md.',
      });
      continue;
    }

    if (file.size === 0) {
      rejected.push({
        filename: file.name,
        error_id: 'ERR-02',
        message: 'File is empty.',
      });
      continue;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      rejected.push({
        filename: file.name,
        error_id: 'ERR-02',
        message: 'File exceeds the 10 MB per-file limit.',
      });
      continue;
    }

    valid.push(file);
  }

  return { valid, rejected };
}
