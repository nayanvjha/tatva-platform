import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keys, READ_TTL_S, Storage, UPLOAD_TTL_S } from './storage';

/**
 * The URL builders (TC14.4 item 2, D-TC-108; threats T1 and T15). Signing is local: no request
 * reaches storage. Object keys carry a random file id only (never an owner id or a file name), a
 * private read lives 300 s with a no-store response, and the upload policy pins the key, the type
 * and the exact size. The URLs signed here are test values; they are never printed.
 */
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway',
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: 'http://127.0.0.1:9002',
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('object keys', () => {
  it('are a random file id under a purpose-free prefix, and nothing else', () => {
    const fileId = randomUUID();
    const all = [
      keys.incoming(fileId),
      keys.variant(fileId, 'original'),
      keys.variant(fileId, 'display'),
      keys.variant(fileId, 'thumb'),
      keys.variant(fileId, 'w400'),
      keys.variant(fileId, 'w800'),
      keys.cropVariant(fileId, 'v1', 'display'),
    ];
    for (const key of all) {
      const ids = key.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g) ?? [];
      expect(ids, key).toEqual([fileId]);
      expect(key).toMatch(/^(incoming|files)\//);
    }
    expect(keys.variant(fileId, 'w400').endsWith('.webp')).toBe(true);
    expect(keys.variant(fileId, 'display').endsWith('.jpg')).toBe(true);
    expect(UUID.test(fileId)).toBe(true);
  });
});

describe('signed private reads', () => {
  it('live 300 s by default, force the stored type and no-store, and name only the key', async () => {
    expect(READ_TTL_S).toBe(300);
    const fileId = randomUUID();
    const before = Date.now();
    const { url, expiresAt } = await storage.signedRead(
      keys.variant(fileId, 'display'),
      'image/jpeg',
    );
    const u = new URL(url);
    expect(u.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(u.searchParams.get('response-content-type')).toBe('image/jpeg');
    expect(u.searchParams.get('response-cache-control')).toBe('private, no-store');
    // An image is shown inline; anything else is a download.
    expect(u.searchParams.get('response-content-disposition')).toBeNull();
    expect(u.pathname).toBe(`/tatva-test-private/files/${fileId}/display.jpg`);
    expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(299_000);
    expect(expiresAt.getTime() - before).toBeLessThanOrEqual(301_000);
  });

  it('take a shorter life when asked and force a download for anything not an image', async () => {
    const { url } = await storage.signedRead(
      `files/${randomUUID()}/export.pdf`,
      'application/pdf',
      60,
    );
    const u = new URL(url);
    expect(u.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(u.searchParams.get('response-content-disposition')).toBe('attachment');
  });
});

describe('presigned uploads', () => {
  it('pin the exact key, type and size, and expire in 600 s', async () => {
    expect(UPLOAD_TTL_S).toBe(600);
    const key = keys.incoming(randomUUID());
    const before = Date.now();
    const upload = await storage.presignUpload(key, 'image/jpeg', 2_004);
    const policy = JSON.parse(Buffer.from(upload.fields.Policy!, 'base64').toString('utf8')) as {
      expiration: string;
      conditions: unknown[];
    };
    expect(policy.conditions).toEqual(
      expect.arrayContaining([
        ['eq', '$key', key],
        ['eq', '$Content-Type', 'image/jpeg'],
        ['content-length-range', 2_004, 2_004],
      ]),
    );
    const life = new Date(policy.expiration).getTime() - before;
    expect(life).toBeGreaterThan(590_000);
    expect(life).toBeLessThanOrEqual(601_000);
    expect(upload.fields.key).toBe(key);
  });
});

describe('listOlder (RR-9, eval picture sweep)', () => {
  it('pages through the prefix and keeps keys written before the cut-off, up to max', async () => {
    const s = new Storage({
      APP_ENV: 'test',
      S3_PROVIDER: 'railway',
      S3_REGION: 'ap-south-1',
      S3_ENDPOINT: 'http://127.0.0.1:9002',
      S3_FORCE_PATH_STYLE: true,
      S3_PRIVATE_BUCKET: 'tatva-test-private',
      S3_MEDIA_BUCKET: 'tatva-test-media',
    });
    const old = new Date('2026-10-01T00:00:00Z');
    const fresh = new Date('2026-11-26T00:00:00Z');
    const pages = [
      {
        Contents: [
          { Key: 'eval/a/1.png', LastModified: old },
          { Key: 'eval/a/2.png', LastModified: fresh },
        ],
        IsTruncated: true,
        NextContinuationToken: 't1',
      },
      { Contents: [{ Key: 'eval/b/1.png', LastModified: old }], IsTruncated: false },
    ];
    const sent: { Prefix?: string; ContinuationToken?: string; Bucket?: string }[] = [];
    (s as unknown as { client: { send: (c: { input: never }) => Promise<unknown> } }).client.send =
      (c) => {
        sent.push(c.input);
        return Promise.resolve(pages[sent.length - 1]);
      };
    const cut = new Date('2026-10-28T00:00:00Z');
    expect(await s.listOlder('eval/', cut)).toEqual(['eval/a/1.png', 'eval/b/1.png']);
    expect(sent.map((x) => [x.Bucket, x.Prefix, x.ContinuationToken])).toEqual([
      ['tatva-test-private', 'eval/', undefined],
      ['tatva-test-private', 'eval/', 't1'],
    ]);
    sent.length = 0;
    expect(await s.listOlder('eval/', cut, 1)).toEqual(['eval/a/1.png']);
    expect(sent).toHaveLength(1);
  });
});
