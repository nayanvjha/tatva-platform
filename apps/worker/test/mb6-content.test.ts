import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage } from '@tatva/storage';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runLicenceReview } from '../src/content/licence-review';
import { runRemovalPurge } from '../src/content/removal-purge';
import { runRemovalSlaSweep } from '../src/content/removal-sla';
import type { ImageModerator } from '../src/media/moderation';
import { processFile } from '../src/media/process-file';
import { resaved, scene } from './fixtures/scenes';

/** MB-6 worker parts (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/07 section 12). */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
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
const deps = () => ({ sql: temp.sql, storage, moderator: approve, log });

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000160', 'Asha', 'active', 'professional') RETURNING id`;
  owner = u!.id;
});
afterAll(async () => {
  await temp?.drop();
});

async function uploaded(
  bytes: Buffer,
  opts: { kind?: string; rights?: Record<string, unknown> | null } = {},
) {
  const sha = createHash('sha256').update(bytes).digest('hex');
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, moderation_status,
                       upload_completed_at, source_kind, rights, sha256)
    VALUES (${owner}, 'cover', ${'incoming/' + Math.random().toString(36).slice(2)}, 'image/jpeg',
            ${bytes.length}, 'pending', now(), ${opts.kind ?? 'user_upload'},
            ${opts.rights === undefined || opts.rights === null ? null : JSON.stringify(opts.rights)}::jsonb, ${sha})
    RETURNING id`;
  await temp.sql`UPDATE files SET storage_key = ${keys.incoming(row!.id)} WHERE id = ${row!.id}`;
  await storage.write(keys.incoming(row!.id), bytes, 'image/jpeg');
  return { id: row!.id, sha };
}

const status = async (id: string) =>
  (
    await temp.sql<{ moderation_status: string; variants: Record<string, string> }[]>`
      SELECT moderation_status, variants FROM files WHERE id = ${id}`
  )[0]!;

async function removalFor(fileId: string, resolution: 'removed' | 'withdrawn' | null) {
  const [r] = await temp.sql<{ id: string }[]>`
    INSERT INTO removal_requests (target_kind, target_id, kind, received_at, due_at, status,
                                  acknowledged_at, resolved_at, resolution)
    VALUES ('file', ${fileId}, 'other', now() - interval '2 hours', now() - interval '1 hour',
            ${resolution ? 'resolved' : 'open'}::removal_request_status,
            ${resolution ? new Date().toISOString() : null}, ${resolution ? new Date().toISOString() : null},
            ${resolution}::removal_resolution)
    RETURNING id`;
  return r!.id;
}

describe('J-12 holds (AC-4, AC-5)', () => {
  it('a re-upload of removed content is held, by sha256 and by near pHash', async () => {
    const original = await scene('living');
    const first = await uploaded(original);
    await processFile(deps(), first.id);
    expect((await status(first.id)).moderation_status).toBe('approved');
    const req = await removalFor(first.id, 'removed');
    const [fp] = await temp.sql<
      { phash: string | null }[]
    >`SELECT phash::text AS phash FROM files WHERE id = ${first.id}`;
    await temp.sql`INSERT INTO removed_fingerprints (sha256, phash, removal_request_id)
                   VALUES (${first.sha}, ${fp!.phash}::bigint, ${req})`;

    const same = await uploaded(original);
    await processFile(deps(), same.id);
    expect((await status(same.id)).moderation_status).toBe('flagged');

    const near = await uploaded(await resaved(original));
    await processFile(deps(), near.id);
    expect((await status(near.id)).moderation_status).toBe('flagged');
    const [audit] = await temp.sql<{ after: { reasons: string[] } }[]>`
      SELECT after FROM audit_log WHERE action = 'media.held_on_upload' AND entity_id = ${near.id}`;
    expect(audit!.after.reasons).toContain('removed_fingerprint');

    const other = await uploaded(await scene('kitchen'));
    await processFile(deps(), other.id);
    expect((await status(other.id)).moderation_status).toBe('approved');
  });

  it('a licensed file with an incomplete rights record is held; a complete one is not', async () => {
    const bytes = await scene('kitchen', 1200, 900);
    const incomplete = await uploaded(bytes, {
      kind: 'licensed',
      rights: { licence_id: 'pixabay' },
    });
    await processFile(deps(), incomplete.id);
    expect((await status(incomplete.id)).moderation_status).toBe('flagged');
    const complete = await uploaded(await scene('kitchen', 1000, 750), {
      kind: 'licensed',
      rights: {
        licence_id: 'pixabay',
        source_url: 'https://pixabay.com/photos/kitchen-1/',
        source_id: '1',
        author: 'A',
        attribution_text: 'Image from Pixabay',
        pulled_at: '2026-10-20T00:00:00.000Z',
        review_due_at: '2027-10-20T00:00:00.000Z',
      },
    });
    await processFile(deps(), complete.id);
    expect((await status(complete.id)).moderation_status).toBe('approved');
  });
});

describe('removal purge (AC-5)', () => {
  it('deletes the public derivatives once, keeps the original, and does nothing for an unremoved file', async () => {
    const f = await uploaded(await scene('living', 1400, 1050));
    await processFile(deps(), f.id);
    const before = await status(f.id);
    expect(before.variants.w400).toBeDefined();
    const notYet = await removalFor(f.id, 'removed');
    expect(
      await runRemovalPurge(temp.sql, storage, { removalRequestId: notYet, fileId: f.id }),
    ).toEqual({ purged: 0, skipped: 'not_removed' });
    await temp.sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${f.id}`;
    const first = await runRemovalPurge(temp.sql, storage, {
      removalRequestId: notYet,
      fileId: f.id,
    });
    expect(first.purged).toBeGreaterThanOrEqual(4);
    expect(await storage.head(keys.variant(f.id, 'w400'))).toBeNull();
    expect(await storage.head(keys.variant(f.id, 'display'))).toBeNull();
    expect(await storage.head(before.variants.original!)).not.toBeNull();
    expect(Object.keys((await status(f.id)).variants)).toEqual(['original']);
    // Idempotent: a re-run deletes what is already gone without failing.
    const again = await runRemovalPurge(temp.sql, storage, {
      removalRequestId: notYet,
      fileId: f.id,
    });
    expect(again.skipped).toBeUndefined();
    const withdrawn = await removalFor(f.id, 'withdrawn');
    expect(
      await runRemovalPurge(temp.sql, storage, { removalRequestId: withdrawn, fileId: f.id }),
    ).toEqual({ purged: 0, skipped: 'missing' });
  });
});

describe('removal SLA sweep', () => {
  it('raises each overdue request once and writes nothing to the request row', async () => {
    const target = '00000000-0000-4000-8000-000000006001';
    const [r] = await temp.sql<{ id: string }[]>`
      INSERT INTO removal_requests (target_kind, target_id, kind, received_at, due_at, acknowledge_due_at)
      VALUES ('file', ${target}, 'rights_holder', now() - interval '3 days', now() - interval '1 hour',
              now() - interval '2 days')
      RETURNING id`;
    const first = await runRemovalSlaSweep(temp.sql);
    expect(first.raised).toBeGreaterThanOrEqual(2);
    const second = await runRemovalSlaSweep(temp.sql);
    expect(second.raised).toBe(0);
    const audits = await temp.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE entity_id = ${r!.id} ORDER BY action`;
    expect(audits.map((a) => a.action)).toEqual(['removal.acknowledge_overdue', 'removal.overdue']);
    const [row] = await temp.sql`SELECT status FROM removal_requests WHERE id = ${r!.id}`;
    expect(row).toMatchObject({ status: 'open' });
  });
});

describe('J-34 licence review (AC-8)', () => {
  it('exits at once while features.licensed_content is off', async () => {
    expect(await runLicenceReview(temp.sql)).toEqual({ skipped: 'disabled', held: 0 });
  });

  it('when switched on, holds a licensed file whose review date passed', async () => {
    const f = await uploaded(await scene('living', 900, 675), {
      kind: 'licensed',
      rights: { review_due_at: '2026-01-01T00:00:00.000Z' },
    });
    await temp.sql`UPDATE files SET moderation_status = 'approved', scan_status = 'clean' WHERE id = ${f.id}`;
    await temp.sql`UPDATE settings SET value = '{"enabled":true}' WHERE key = 'features.licensed_content'`;
    try {
      const result = await runLicenceReview(temp.sql);
      expect(result.held).toBeGreaterThanOrEqual(1);
      expect((await status(f.id)).moderation_status).toBe('flagged');
    } finally {
      await temp.sql`UPDATE settings SET value = '{"enabled":false}' WHERE key = 'features.licensed_content'`;
    }
  });
});
