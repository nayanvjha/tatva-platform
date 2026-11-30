import { createHash } from 'node:crypto';
import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage } from '@tatva/storage';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadWorkerEnv } from '../src/env';
import { decide, StaffReviewModerator, type ImageModerator } from '../src/media/moderation';
import { processFile } from '../src/media/process-file';
import { runFilePurge } from '../src/media/purge-files';

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
const endpoint = process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002';
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: endpoint,
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});
const log = { info: vi.fn(), warn: vi.fn() };
const approve: ImageModerator = {
  check: vi.fn(() => Promise.resolve({ flagged: false, categories: [] })),
};

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES ('+919800000020', 'Asha', 'active', 'professional')
    RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await temp?.drop();
});

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Inserts a completed upload and puts its bytes in quarantine, as the API and the app would. */
async function uploaded(
  bytes: Buffer,
  opts: { mime?: string; purpose?: string; sha256?: string; size?: number } = {},
) {
  const purpose = opts.purpose ?? 'cover';
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, sha256, moderation_status, upload_completed_at)
    VALUES (${owner}, ${purpose}::file_purpose, ${'incoming/' + Math.random().toString(36).slice(2)},
            ${opts.mime ?? 'image/jpeg'}, ${opts.size ?? bytes.length}, ${opts.sha256 ?? sha(bytes)},
            ${purpose === 'verification' || purpose === 'message' ? 'not_applicable' : 'pending'}::moderation_status, now())
    RETURNING id`;
  await temp.sql`UPDATE files SET storage_key = ${keys.incoming(row!.id)} WHERE id = ${row!.id}`;
  await storage.write(keys.incoming(row!.id), bytes, opts.mime ?? 'image/jpeg');
  return row!.id;
}
const fileRow = async (id: string) => (await temp.sql`SELECT * FROM files WHERE id = ${id}`)[0]!;
const deps = (moderator: ImageModerator = approve) => ({ sql: temp.sql, storage, moderator, log });

/** A 1200 x 800 photo-like JPEG carrying GPS EXIF and orientation 6 (rotate 90°). */
async function phonePhoto(): Promise<Buffer> {
  return sharp({
    create: { width: 1200, height: 800, channels: 3, background: { r: 120, g: 90, b: 60 } },
  })
    .jpeg()
    .withExif({
      IFD0: { Make: 'TestPhone', Model: 'X' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '28/1 27/1 0/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '77/1 2/1 0/1',
      },
    })
    .withMetadata({ orientation: 6 })
    .toBuffer();
}

describe('J-12 processing', () => {
  it('re-encodes, applies orientation, removes every metadata block and writes three derivatives', async () => {
    const photo = await phonePhoto();
    expect((await sharp(photo).metadata()).exif).toBeDefined();
    const id = await uploaded(photo);
    expect(await processFile(deps(), id)).toEqual({ result: 'processed', moderation: 'approved' });

    const row = await fileRow(id);
    expect(row).toMatchObject({
      scan_status: 'clean',
      moderation_status: 'approved',
      exif_stripped: true,
      sniffed_mime: 'image/jpeg',
      width: 800, // orientation 6 applied
      height: 1200,
      storage_key: keys.variant(id, 'original'),
    });
    expect(await storage.head(keys.incoming(id))).toBeNull();
    for (const variant of ['original', 'display', 'thumb'] as const) {
      const out = await storage.read(keys.variant(id, variant), 20_000_000);
      const meta = await sharp(out).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
      expect(out.includes(Buffer.from('TestPhone'))).toBe(false);
    }
    expect(
      (await sharp(await storage.read(keys.variant(id, 'thumb'), 1e7)).metadata()).height,
    ).toBe(640);
    // Each derivative's size is recorded with it (D-P8-23).
    const [sizes] = await temp.sql<
      { variants_meta: Record<string, { w: number; h: number; bytes: number }> }[]
    >`
      SELECT variants_meta FROM files WHERE id = ${id}`;
    for (const variant of ['original', 'display', 'thumb'] as const) {
      const out = await storage.read(keys.variant(id, variant), 20_000_000);
      const meta = await sharp(out).metadata();
      expect(sizes!.variants_meta[variant]).toEqual({
        w: meta.width,
        h: meta.height,
        bytes: out.length,
      });
    }
    expect(await processFile(deps(), id)).toEqual({ result: 'skipped' });
  });

  it('keeps the display image at or under 1.5 MB even for a large noisy photo', async () => {
    // Gaussian noise is the worst case for JPEG size; generated natively so the test stays fast.
    const big = await sharp({
      create: {
        width: 4000,
        height: 3000,
        channels: 3,
        background: '#808080',
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    })
      .jpeg({ quality: 95 })
      .toBuffer();
    const id = await uploaded(big, { purpose: 'portfolio' });
    expect((await processFile(deps(), id)).result).toBe('processed');
    const display = await storage.read(keys.variant(id, 'display'), 1e8);
    expect(display.length).toBeLessThanOrEqual(1_572_864);
  }, 360_000); // CPU-bound 12 MP encode: slow when `pnpm check` runs every package at once

  it('destroys payloads appended to or hidden inside an image (polyglot)', async () => {
    const base = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();
    const marker = '<script>alert(1)</script>PK\u0003\u0004';
    // Appended after the end-of-image marker, and inside a comment segment after SOI.
    const appended = Buffer.concat([base, Buffer.from(marker)]);
    const comment = Buffer.concat([
      base.subarray(0, 2),
      Buffer.from([0xff, 0xfe, 0x00, marker.length + 2]),
      Buffer.from(marker),
      base.subarray(2),
    ]);
    for (const bytes of [appended, comment]) {
      const id = await uploaded(bytes);
      expect((await processFile(deps(), id)).result).toBe('processed');
      for (const v of ['original', 'display', 'thumb'] as const) {
        const out = await storage.read(keys.variant(id, v), 1e7);
        expect(out.includes(Buffer.from('<script>'))).toBe(false);
        expect(out.includes(Buffer.from('PK\u0003\u0004'))).toBe(false);
      }
    }
  });

  it('blocks wrong types, mismatched declarations, broken images and tampered bytes', async () => {
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } })
      .png()
      .toBuffer();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const gif = Buffer.from('GIF89a\u0001\u0000\u0001\u0000\u0000\u0000\u0000;');
    const brokenJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 1)]);
    const good = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer();
    const cases: [Buffer, Parameters<typeof uploaded>[1], string][] = [
      [png, { mime: 'image/jpeg' }, 'type_mismatch'],
      [svg, { mime: 'image/jpeg' }, 'type_not_allowed'],
      [gif, { mime: 'image/png' }, 'type_not_allowed'],
      [brokenJpeg, {}, 'undecodable'],
      [good, { sha256: 'b'.repeat(64) }, 'checksum_mismatch'],
      [good, { size: good.length + 1 }, 'size_mismatch'],
    ];
    for (const [bytes, opts, reason] of cases) {
      const id = await uploaded(bytes, opts);
      expect(await processFile(deps(), id)).toEqual({ result: 'blocked', reason });
      const row = await fileRow(id);
      expect(row).toMatchObject({ scan_status: 'blocked', exif_stripped: false, variants: {} });
      expect(await storage.head(keys.incoming(id))).toBeNull();
    }
    // A PNG declared as a PNG is fine and comes out as JPEG.
    const id = await uploaded(png, { mime: 'image/png' });
    expect((await processFile(deps(), id)).result).toBe('processed');
    expect((await fileRow(id)).sniffed_mime).toBe('image/png');
  });

  it('blocks an image whose header declares more than MAX_INPUT_PIXELS before decoding it (TC14.4)', async () => {
    // A 69-byte PNG that claims 8,000 x 8,000 (64 MP): a decompression bomb is refused from its
    // header, so the worker never allocates the pixels.
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc32 = (buf: Buffer) => {
      let crc = 0xffffffff;
      for (const byte of buf) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
      return (crc ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
      const head = Buffer.alloc(4);
      head.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type), data]);
      const tail = Buffer.alloc(4);
      tail.writeUInt32BE(crc32(body));
      return Buffer.concat([head, body, tail]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(8000, 0);
    ihdr.writeUInt32BE(8000, 4);
    ihdr[8] = 8; // bit depth; colour type 0 (grey)
    const { deflateSync } = await import('node:zlib');
    const bomb = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.alloc(100))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    const id = await uploaded(bomb, { mime: 'image/png' });
    expect(await processFile(deps(), id)).toEqual({ result: 'blocked', reason: 'too_many_pixels' });
    expect(await fileRow(id)).toMatchObject({ scan_status: 'blocked', variants: {} });
    expect(await storage.head(keys.incoming(id))).toBeNull();
  });

  it('holds flagged public-bound images and never sends private purposes to moderation', async () => {
    const photo = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#a00' },
    })
      .jpeg()
      .toBuffer();
    const flagging: ImageModerator = {
      check: vi.fn(() => Promise.resolve({ flagged: true, categories: ['Violence'] })),
    };
    const held = await uploaded(photo, { purpose: 'portfolio' });
    expect(await processFile(deps(flagging), held)).toEqual({
      result: 'processed',
      moderation: 'flagged',
    });
    expect(await fileRow(held)).toMatchObject({
      scan_status: 'clean',
      moderation_status: 'flagged',
    });

    const doc = await uploaded(photo, { purpose: 'verification' });
    const spy = vi.fn();
    expect(await processFile(deps({ check: spy }), doc)).toEqual({
      result: 'processed',
      moderation: 'not_applicable',
    });
    expect(spy).not.toHaveBeenCalled();
    expect((await fileRow(doc)).moderation_status).toBe('not_applicable');
  });

  it('leaves public-bound images pending for staff review under staff_review (D-RW-04)', async () => {
    const photo = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#0a0' },
    })
      .jpeg()
      .toBuffer();
    const cover = await uploaded(photo, { purpose: 'cover' });
    expect(await processFile(deps(new StaffReviewModerator()), cover)).toEqual({
      result: 'processed',
      moderation: 'pending',
    });
    expect(await fileRow(cover)).toMatchObject({
      scan_status: 'clean',
      moderation_status: 'pending',
    });
  });
});

describe('J-12 on a design asset picture (Scenario 2 W0.06)', () => {
  it('cleans a design_asset texture, writes its derivatives and leaves it for staff review', async () => {
    const texture = await sharp({
      create: { width: 640, height: 640, channels: 3, background: '#8c8a6a' },
    })
      .jpeg()
      .toBuffer();
    const id = await uploaded(texture, { purpose: 'design_asset' });
    expect(await processFile(deps(), id)).toEqual({ result: 'processed', moderation: 'pending' });
    const row = await fileRow(id);
    expect(row).toMatchObject({
      scan_status: 'clean',
      moderation_status: 'pending',
      exif_stripped: true,
    });
    expect(Object.keys(row.variants as Record<string, string>)).toEqual(
      expect.arrayContaining(['original', 'display', 'thumb']),
    );
  });
});

describe('moderation rule', () => {
  const setting = { min_confidence: 80, flag_categories: [] as string[] };
  it('holds any top-level category over the floor while ops have not chosen categories', () => {
    expect(decide([{ name: 'Violence', confidence: 91 }], setting)).toEqual({
      flagged: true,
      categories: ['Violence'],
    });
    expect(decide([{ name: 'Violence', confidence: 60 }], setting).flagged).toBe(false);
    expect(decide([], setting).flagged).toBe(false);
  });
  it('holds only the chosen categories once ops choose them', () => {
    const chosen = { ...setting, flag_categories: ['Explicit'] };
    expect(decide([{ name: 'Alcohol', confidence: 99 }], chosen).flagged).toBe(false);
    expect(decide([{ name: 'explicit', confidence: 85 }], chosen).flagged).toBe(true);
  });
});

describe('J-15 file purge', () => {
  it('removes abandoned uploads after 24 hours and deleted files, with their objects', async () => {
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#0f0' } })
      .jpeg()
      .toBuffer();
    const [old] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, created_at)
      VALUES (${owner}, 'portfolio', ${'incoming/x-' + Date.now()}, 'image/jpeg', 10, now() - interval '25 hours')
      RETURNING id`;
    await temp.sql`UPDATE files SET storage_key = ${keys.incoming(old!.id)} WHERE id = ${old!.id}`;
    await storage.write(keys.incoming(old!.id), bytes, 'image/jpeg');
    const [fresh] = await temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
      VALUES (${owner}, 'portfolio', ${'incoming/y-' + Date.now()}, 'image/jpeg', 10) RETURNING id`;
    const processed = await uploaded(bytes);
    await processFile(deps(), processed);
    await temp.sql`UPDATE files SET deleted_at = now() WHERE id = ${processed}`;

    const result = await runFilePurge(temp.sql, storage);
    expect(result.abandoned).toBeGreaterThanOrEqual(1);
    expect(result.deleted).toBeGreaterThanOrEqual(1);
    expect(
      await temp.sql`SELECT id FROM files WHERE id IN (${old!.id}, ${processed})`,
    ).toHaveLength(0);
    expect(await temp.sql`SELECT id FROM files WHERE id = ${fresh!.id}`).toHaveLength(1);
    expect(await storage.head(keys.incoming(old!.id))).toBeNull();
    expect(await storage.head(keys.variant(processed, 'display'))).toBeNull();
  });
});

describe('worker environment', () => {
  const base = {
    APP_ENV: 'local',
    DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/tatva',
    VALKEY_URL: 'redis://127.0.0.1:6380',
    S3_PRIVATE_BUCKET: 'a-private',
    S3_MEDIA_BUCKET: 'a-media',
  };
  it('defaults to staff review and refuses the approve-everything moderator outside local and test', () => {
    expect(loadWorkerEnv({ ...base, MODERATION_PROVIDER: 'dev_approve' }).MODERATION_PROVIDER).toBe(
      'dev_approve',
    );
    expect(() =>
      loadWorkerEnv({ ...base, APP_ENV: 'staging', MODERATION_PROVIDER: 'dev_approve' }),
    ).toThrow(/MODERATION_PROVIDER/);
    expect(loadWorkerEnv(base).MODERATION_PROVIDER).toBe('staff_review');
    expect(
      loadWorkerEnv({
        ...base,
        APP_ENV: 'staging',
        MODERATION_PROVIDER: 'staff_review',
        S3_ENDPOINT: 'https://t3.storageapi.dev',
        S3_ACCESS_KEY_ID: 'tid_a',
        S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
      }).MODERATION_PROVIDER,
    ).toBe('staff_review');
  });
});
