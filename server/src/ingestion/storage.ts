import fs from 'node:fs/promises';
import path from 'node:path';

export type UnlinkStoredFileResult =
  | { ok: true }
  | { ok: false; reason: 'unsafe_path' | 'unlink_failed' };

/**
 * Safely unlinks a single stored evidence file inside `uploadsDir`.
 * - Rejects any path-traversal or separator-containing `storedName` before touching disk.
 * - Treats ENOENT (file already absent) as clean success.
 * - Reports any real filesystem deletion failure explicitly so callers can return ERR-12.
 */
export async function safeUnlinkStoredFile(
  uploadsDir: string,
  storedName: string,
): Promise<UnlinkStoredFileResult> {
  if (
    !storedName ||
    storedName === '.' ||
    storedName === '..' ||
    storedName.includes('/') ||
    storedName.includes('\\') ||
    path.basename(storedName) !== storedName
  ) {
    return { ok: false, reason: 'unsafe_path' };
  }

  const baseDir = path.resolve(uploadsDir);
  const targetPath = path.resolve(baseDir, storedName);
  const rel = path.relative(baseDir, targetPath);

  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return { ok: false, reason: 'unsafe_path' };
  }

  try {
    await fs.unlink(targetPath);
    return { ok: true };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'ENOENT') {
      return { ok: true };
    }
    return { ok: false, reason: 'unlink_failed' };
  }
}
