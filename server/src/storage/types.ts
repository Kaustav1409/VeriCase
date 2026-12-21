export type StorageProviderName = 'local' | 's3';

export type DeleteObjectResult =
  | { ok: true }
  | { ok: false; reason: 'unsafe_key' | 'delete_failed' };

/**
 * Pluggable raw evidence artifact storage interface.
 * Phase 2 provides LocalEvidenceStorage; Phase 3 adds S3/Cloudflare R2 compatibility
 * behind this exact contract without changing ingestion, retrieval, or route contracts.
 */
export interface EvidenceStorage {
  readonly providerName: StorageProviderName;
  putObject(key: string, data: Buffer, contentType: string): Promise<void>;
  getObject(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
  deleteObject(key: string): Promise<DeleteObjectResult>;
}
