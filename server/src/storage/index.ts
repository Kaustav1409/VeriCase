import type { AppConfig } from '../config.js';
import { LocalEvidenceStorage } from './local.js';
import { S3EvidenceStorage } from './s3.js';
import type { EvidenceStorage } from './types.js';

export function createEvidenceStorage(cfg: AppConfig): EvidenceStorage {
  if (cfg.storageProvider === 'local') {
    return new LocalEvidenceStorage(cfg.uploadsDir);
  }
  if (cfg.storageProvider === 's3') {
    if (!cfg.s3Bucket || !cfg.s3AccessKeyId || !cfg.s3SecretAccessKey) {
      throw new Error('S3 storage configuration is incomplete.');
    }
    return new S3EvidenceStorage({
      bucket: cfg.s3Bucket,
      region: cfg.s3Region,
      endpoint: cfg.s3Endpoint,
      accessKeyId: cfg.s3AccessKeyId,
      secretAccessKey: cfg.s3SecretAccessKey,
      forcePathStyle: cfg.s3ForcePathStyle,
      keyPrefix: cfg.s3KeyPrefix,
    });
  }
  throw new Error(`Unsupported STORAGE_PROVIDER="${String(cfg.storageProvider)}"`);
}

export { buildCaseStorageKey, computeSha256Hex, isStorageKeyOwnedByCase, isValidStorageKey } from './keys.js';
export { LocalEvidenceStorage } from './local.js';
export { S3EvidenceStorage, type S3ClientLike, type S3EvidenceStorageOptions } from './s3.js';
export type { DeleteObjectResult, EvidenceStorage, StorageProviderName } from './types.js';
