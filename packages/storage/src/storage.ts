import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StorageEnv } from './config';

/** 10 §6.2 step 2: presigned POST valid 10 minutes. */
export const UPLOAD_TTL_S = 600;
/** 10 §6.3: private reads through 5-minute presigned GET URLs. */
export const READ_TTL_S = 300;

export type Bucket = 'private' | 'media';
export type Variant = 'original' | 'display' | 'thumb' | 'w400' | 'w800';

/** WebP tile rungs (MB-2, 21/04 section 3.3); the P5 rungs stay JPEG. */
export const WEBP_VARIANTS: readonly Variant[] = ['w400', 'w800'];
export const contentTypeOfVariant = (variant: Variant): string =>
  WEBP_VARIANTS.includes(variant) ? 'image/webp' : 'image/jpeg';

/** Object keys are random ids under a purpose-free prefix, never user file names (10 §6.1). */
export const keys = {
  incoming: (fileId: string) => `incoming/${fileId}`,
  variant: (fileId: string, variant: Variant) =>
    `files/${fileId}/${variant}.${WEBP_VARIANTS.includes(variant) ? 'webp' : 'jpg'}`,
  /** Private crop derivative of a portfolio image (D-P6-20), one pair per crop version. */
  cropVariant: (fileId: string, version: string, variant: 'display' | 'thumb') =>
    `files/${fileId}/crop-${version}-${variant}.jpg`,
};

export interface PresignedUpload {
  url: string;
  fields: Record<string, string>;
  expiresAt: Date;
}

function isMissing(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404;
}

export class Storage {
  private readonly client: S3Client;
  /** Signs URLs handed to the app; differs only when the app reaches storage by another host. */
  private readonly signer: S3Client;
  private readonly buckets: Record<Bucket, string>;

  constructor(env: StorageEnv) {
    const base: S3ClientConfig = {
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    };
    this.client = new S3Client({
      ...base,
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
    });
    const publicEndpoint = env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT;
    this.signer = new S3Client({
      ...base,
      ...(publicEndpoint ? { endpoint: publicEndpoint } : {}),
    });
    this.buckets = { private: env.S3_PRIVATE_BUCKET, media: env.S3_MEDIA_BUCKET };
  }

  /**
   * Presigned POST to the private quarantine key (10 §6.2 step 2): exact key, exact
   * Content-Type and exactly the declared size, so the stored object matches the record.
   */
  async presignUpload(
    key: string,
    contentType: string,
    sizeBytes: number,
  ): Promise<PresignedUpload> {
    const { url, fields } = await createPresignedPost(this.signer, {
      Bucket: this.buckets.private,
      Key: key,
      Conditions: [
        ['eq', '$key', key],
        ['eq', '$Content-Type', contentType],
        ['content-length-range', sizeBytes, sizeBytes],
      ],
      Fields: { 'Content-Type': contentType },
      Expires: UPLOAD_TTL_S,
    });
    return { url, fields, expiresAt: new Date(Date.now() + UPLOAD_TTL_S * 1000) };
  }

  async head(key: string, bucket: Bucket = 'private'): Promise<{ size: number } | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({ Bucket: this.buckets[bucket], Key: key }),
      );
      return { size: res.ContentLength ?? 0 };
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  /** Reads an object fully; refuses anything larger than `maxBytes` before buffering it. */
  async read(key: string, maxBytes: number, bucket: Bucket = 'private'): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.buckets[bucket], Key: key }),
    );
    if ((res.ContentLength ?? 0) > maxBytes) throw new Error('object larger than allowed');
    const bytes = await res.Body!.transformToByteArray();
    if (bytes.byteLength > maxBytes) throw new Error('object larger than allowed');
    return Buffer.from(bytes);
  }

  async write(
    key: string,
    body: Buffer,
    contentType: string,
    bucket: Bucket = 'private',
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.buckets[bucket],
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl:
          bucket === 'media' ? 'public, max-age=31536000, immutable' : 'private, no-store',
      }),
    );
  }

  async copyToMedia(key: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.buckets.media,
        Key: key,
        CopySource: `${this.buckets.private}/${key}`,
      }),
    );
  }

  /**
   * RR-9 (LIVE-01 F-4): keys under `prefix` last written before `before`, at most `max`. For sweeps
   * of objects that have no `files` row (AI eval pictures under `eval/`).
   */
  async listOlder(
    prefix: string,
    before: Date,
    max = 1000,
    bucket: Bucket = 'private',
  ): Promise<string[]> {
    const out: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.buckets[bucket],
          Prefix: prefix,
          ...(token ? { ContinuationToken: token } : {}),
        }),
      );
      for (const o of page.Contents ?? []) {
        if (o.Key && o.LastModified && o.LastModified < before) out.push(o.Key);
        if (out.length >= max) return out;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  /** Idempotent: deleting a missing object succeeds. */
  async remove(key: string, bucket: Bucket = 'private'): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.buckets[bucket], Key: key }));
  }

  /**
   * 5-minute presigned GET (10 §6.3); a board PDF passes its own life (A4, D-A4-13). The response type is forced to the stored (sniffed and
   * re-encoded) type. The URL is a bearer credential: callers must never log it.
   */
  async signedRead(
    key: string,
    contentType: string,
    ttlSeconds: number = READ_TTL_S,
    /** G-15: force a download (an exported PNG or JPG), with an optional file name. */
    opts: { attachment?: string | true } = {},
  ): Promise<{ url: string; expiresAt: Date }> {
    const attach = opts.attachment
      ? opts.attachment === true
        ? 'attachment'
        : `attachment; filename="${opts.attachment.replace(/[^\w .-]/g, '_')}"`
      : null;
    const url = await getSignedUrl(
      this.signer,
      new GetObjectCommand({
        Bucket: this.buckets.private,
        Key: key,
        ResponseContentType: contentType,
        ResponseCacheControl: 'private, no-store',
        ...(attach
          ? { ResponseContentDisposition: attach }
          : contentType.startsWith('image/')
            ? {}
            : { ResponseContentDisposition: 'attachment' }),
      }),
      { expiresIn: ttlSeconds },
    );
    return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
  }

  /** Local and test only: creates the two buckets on the S3 stand-in. */
  async ensureBuckets(): Promise<void> {
    for (const bucket of Object.values(this.buckets)) {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch (err) {
        if (!isMissing(err)) throw err;
        await this.client.send(new CreateBucketCommand({ Bucket: bucket }));
      }
    }
  }
}
