import fs from 'node:fs/promises';
import path from 'node:path';
import { isValidStorageKey } from './keys.js';
import type { DeleteObjectResult, EvidenceStorage } from './types.js';

/**
 * Local filesystem implementation of EvidenceStorage rooted at `uploadsDir`.
 * Supports both new case-prefixed keys (`cases/<case_id>/<uuid><ext>`) and
 * legacy flat keys (`<uuid><ext>`), strictly rejecting path traversal.
 */
export class LocalEvidenceStorage implements EvidenceStorage {
  readonly providerName = 'local' as const;
  private readonly baseDir: string;

  constructor(uploadsDir: string) {
    this.baseDir = path.resolve(uploadsDir);
  }

  private resolveSafePath(key: string): string | null {
    if (!isValidStorageKey(key)) {
      return null;
    }
    const targetPath = path.resolve(this.baseDir, key);
    const rel = path.relative(this.baseDir, targetPath);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      return null;
    }
    return targetPath;
  }

  async putObject(key: string, data: Buffer, _contentType: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    if (!targetPath) {
      throw new Error('Unsafe storage key rejected.');
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, data);
  }

  async getObject(key: string): Promise<Buffer | null> {
    const targetPath = this.resolveSafePath(key);
    if (!targetPath) {
      throw new Error('Unsafe storage key rejected.');
    }
    try {
      return await fs.readFile(targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    const targetPath = this.resolveSafePath(key);
    if (!targetPath) {
      return false;
    }
    try {
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }

  async deleteObject(key: string): Promise<DeleteObjectResult> {
    const targetPath = this.resolveSafePath(key);
    if (!targetPath) {
      return { ok: false, reason: 'unsafe_key' };
    }

    try {
      await fs.unlink(targetPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code !== 'ENOENT') {
        return { ok: false, reason: 'delete_failed' };
      }
    }

    // Best-effort cleanup of empty case subdirectories up to (but never including) baseDir
    let dir = path.dirname(targetPath);
    while (dir !== this.baseDir && dir.startsWith(this.baseDir)) {
      try {
        await fs.rmdir(dir);
        dir = path.dirname(dir);
      } catch {
        break;
      }
    }

    return { ok: true };
  }
}
