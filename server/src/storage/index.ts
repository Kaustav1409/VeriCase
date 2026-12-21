import type { AppConfig } from '../config.js';
import { LocalEvidenceStorage } from './local.js';
import type { EvidenceStorage } from './types.js';

export function createEvidenceStorage(cfg: AppConfig): EvidenceStorage {
  if (cfg.storageProvider === 'local') {
    return new LocalEvidenceStorage(cfg.uploadsDir);
  }
  throw new Error(`Unsupported STORAGE_PROVIDER="${String(cfg.storageProvider)}"`);
}

export { buildCaseStorageKey, computeSha256Hex, isStorageKeyOwnedByCase, isValidStorageKey } from './keys.js';
export { LocalEvidenceStorage } from './local.js';
export type { DeleteObjectResult, EvidenceStorage, StorageProviderName } from './types.js';
