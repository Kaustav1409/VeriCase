import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { isValidStorageKey } from './keys.js';
import type { DeleteObjectResult, EvidenceStorage } from './types.js';

export interface S3ClientLike {
  send(command: unknown): Promise<unknown>;
}

export interface S3EvidenceStorageOptions {
  bucket: string;
  region?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  forcePathStyle?: boolean;
  keyPrefix?: string;
  client?: S3ClientLike;
}

function normalizePrefix(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new Error('Invalid S3 key prefix configuration.');
  }
  return trimmed;
}

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const typed = err as {
    name?: string;
    Code?: string;
    code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  if (typed.$metadata?.httpStatusCode === 404) return true;
  const name = typed.name ?? typed.Code ?? typed.code ?? '';
  return name === 'NoSuchKey' || name === 'NotFound' || name === '404';
}

async function bodyToBuffer(body: unknown): Promise<Buffer | null> {
  if (body == null) return null;
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body === 'string') return Buffer.from(body, 'utf8');

  if (
    typeof body === 'object' &&
    'transformToByteArray' in body &&
    typeof (body as { transformToByteArray?: unknown }).transformToByteArray === 'function'
  ) {
    const bytes = await (body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
    return Buffer.from(bytes);
  }

  if (typeof body === 'object' && Symbol.asyncIterator in body) {
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
      chunks.push(
        Buffer.isBuffer(chunk)
          ? chunk
          : typeof chunk === 'string'
            ? Buffer.from(chunk, 'utf8')
            : Buffer.from(chunk),
      );
    }
    return Buffer.concat(chunks);
  }

  throw new Error('Unsupported object storage response body.');
}

/**
 * S3-compatible EvidenceStorage adapter (Cloudflare R2, AWS S3, MinIO, etc.).
 * - Validates every object key against strict case-prefixed / legacy-flat rules before calling S3.
 * - Treats 404/NoSuchKey as null on getObject and clean success on deleteObject (legacy compatibility).
 * - Sanitizes all provider errors so credentials, endpoints, and raw SDK internals never leak.
 */
export class S3EvidenceStorage implements EvidenceStorage {
  readonly providerName = 's3' as const;
  private readonly bucket: string;
  private readonly prefix: string;
  private readonly client: S3ClientLike;

  constructor(options: S3EvidenceStorageOptions) {
    const bucket = options.bucket?.trim();
    if (!bucket) {
      throw new Error('S3 storage bucket is required.');
    }
    this.bucket = bucket;
    this.prefix = normalizePrefix(options.keyPrefix);

    if (options.client) {
      this.client = options.client;
    } else {
      if (!options.accessKeyId || !options.secretAccessKey) {
        throw new Error('S3 storage credentials are required.');
      }
      this.client = new S3Client({
        region: options.region?.trim() || 'auto',
        endpoint: options.endpoint?.trim() || undefined,
        forcePathStyle: options.forcePathStyle ?? false,
        credentials: {
          accessKeyId: options.accessKeyId,
          secretAccessKey: options.secretAccessKey,
        },
      });
    }
  }

  private resolveObjectKey(key: string): string | null {
    if (!isValidStorageKey(key)) {
      return null;
    }
    return this.prefix ? `${this.prefix}/${key}` : key;
  }

  async putObject(key: string, data: Buffer, contentType: string): Promise<void> {
    const objectKey = this.resolveObjectKey(key);
    if (!objectKey) {
      throw new Error('Unsafe storage key rejected.');
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
          Body: data,
          ContentType: contentType,
        }),
      );
    } catch {
      throw new Error('Object storage upload failed.');
    }
  }

  async getObject(key: string): Promise<Buffer | null> {
    const objectKey = this.resolveObjectKey(key);
    if (!objectKey) {
      throw new Error('Unsafe storage key rejected.');
    }
    try {
      const response = (await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      )) as { Body?: unknown } | null;

      return await bodyToBuffer(response?.Body ?? null);
    } catch (err) {
      if (isNotFoundError(err)) {
        return null;
      }
      throw new Error('Object storage read failed.');
    }
  }

  async exists(key: string): Promise<boolean> {
    const objectKey = this.resolveObjectKey(key);
    if (!objectKey) {
      return false;
    }
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
      return true;
    } catch (err) {
      if (isNotFoundError(err)) {
        return false;
      }
      throw new Error('Object storage check failed.');
    }
  }

  async deleteObject(key: string): Promise<DeleteObjectResult> {
    const objectKey = this.resolveObjectKey(key);
    if (!objectKey) {
      return { ok: false, reason: 'unsafe_key' };
    }
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
      return { ok: true };
    } catch (err) {
      if (isNotFoundError(err)) {
        return { ok: true };
      }
      return { ok: false, reason: 'delete_failed' };
    }
  }
}
