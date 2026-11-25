import { createHash, randomUUID } from 'node:crypto';
import net from 'node:net';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { keys, Storage, type LibraryImportData } from '@tatva/storage';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runLibraryExpirySweep } from '../src/content/library-expiry';
import {
  FixtureProvider,
  runLibraryImport,
  type LibraryImportDeps,
  type ProviderItem,
} from '../src/content/library-import';
import { runLicenceReview } from '../src/content/licence-review';
import type { ImageModerator } from '../src/media/moderation';
import { processFile } from '../src/media/process-file';
import { resaved, scene } from './fixtures/scenes';

/**
 * Track C Part 3, TC3.4 (D-TC-50, D-TC-51, D-TC-54): J-35 expiry, the J-34 library extension,
 * J-36 import on the fixture adapter only, and the J-12 library additions, against a real database
 * and the SeaweedFS stand-in. A guard fails the suite if any socket opens to a host other than this
 * machine, and `fetch` is never called: no provider, page or image URL is ever reached.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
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

// ---- the network guard --------------------------------------------------------------------------
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '']);
const external: string[] = [];
// eslint-disable-next-line @typescript-eslint/unbound-method -- restored onto the prototype as it was
const realConnect = net.Socket.prototype.connect;
const fetchSpy = vi.fn((input: unknown) => {
  external.push(`fetch ${String(input)}`);
  return Promise.reject(new Error('no network in the library job tests'));
});

beforeAll(async () => {
  net.Socket.prototype.connect = function guarded(this: net.Socket, ...args: unknown[]) {
    const first = args[0];
    const host =
      typeof first === 'object' && first !== null
        ? (first as { path?: string }).path
          ? 'localhost'
          : ((first as { host?: string }).host ?? '')
        : typeof first === 'number'
          ? typeof args[1] === 'string'
            ? args[1]
            : 'localhost'
          : 'localhost';
    if (!LOCAL_HOSTS.has(host)) {
      external.push(`socket ${host}`);
      throw new Error(`socket to ${host} refused by the test guard`);
    }
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  };
  vi.stubGlobal('fetch', fetchSpy);
  temp = await createTempDatabase();
  await storage.ensureBuckets();
});
afterAll(async () => {
  net.Socket.prototype.connect = realConnect;
  vi.unstubAllGlobals();
  await temp?.drop();
});
afterEach(() => {
  expect(external).toEqual([]);
  expect(fetchSpy).not.toHaveBeenCalled();
});

// ---- helpers ------------------------------------------------------------------------------------
const setting = (key: string, value: object) =>
  temp.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const externalSwitch = (enabled: boolean) => setting('features.licensed_content', { enabled });

async function source(channel = 'licensed_provider', name = 'Fixture photos', status = 'active') {
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name, status)
    VALUES (${channel}::content_channel, ${name}, ${status}) RETURNING id`;
  return s!.id;
}

interface LicenceOpts {
  type?: string;
  hotlink?: boolean;
  display?: boolean;
  commercial?: boolean;
  startsAt?: string;
  expiresAt?: string | null;
  reviewDueAt?: string;
}
async function licence(sourceId: string, o: LicenceOpts = {}) {
  const [l] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                  allowed_commercial, allowed_edit, attribution_required,
                                  attribution_text, hotlink_only, starts_at, expires_at,
                                  review_due_at)
    VALUES (${sourceId}, ${o.type ?? 'pixabay'}, 'Fixture holder', ${o.display ?? true},
            ${o.commercial ?? true}, true, true, 'Image from the fixture provider',
            ${o.hotlink ?? false}, ${o.startsAt ?? new Date(Date.now() - 30 * 86_400_000).toISOString()},
            ${o.expiresAt ?? null}, ${o.reviewDueAt ?? new Date(Date.now() + 180 * 86_400_000).toISOString()})
    RETURNING id`;
  return l!.id;
}

const iso = (minutesFromNow: number) =>
  new Date(Date.now() + minutesFromNow * 60_000).toISOString();

/** A published library design as TC3.2's publish leaves it (holder-owned, clean, approved file). */
async function published(o: {
  licenceId: string;
  sourceId: string;
  assetExpiresAt?: string | null;
}) {
  const fileId = randomUUID();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, width, height,
                       scan_status, moderation_status, exif_stripped, upload_completed_at,
                       source_kind, rights, variants)
    VALUES (${fileId}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${keys.variant(fileId, 'original')},
            'image/jpeg', 1000, 2400, 1600, 'clean', 'approved', true, now(), 'tatva_owned',
            ${JSON.stringify({ licence_id: 'tatva-assignment', licence_record_id: o.licenceId })}::jsonb,
            ${JSON.stringify({ display: keys.variant(fileId, 'display') })}::jsonb)`;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${fileId}, (SELECT id FROM studio_categories WHERE slug = 'living-rooms'),
            'A library living room', '{"label":"tatva_editorial"}'::jsonb, 'published', now())
    RETURNING id`;
  const [a] = await temp.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist,
                                studio_design_id, published_at, expires_at)
    VALUES ('published', ${o.sourceId}, ${o.licenceId}, ${fileId}, 'A library living room',
            (SELECT id FROM studio_categories WHERE slug = 'living-rooms'), '{}'::jsonb, ${d!.id},
            now(), ${o.assetExpiresAt ?? null})
    RETURNING id`;
  return { asset: a!.id, design: d!.id, file: fileId };
}

const assetStatus = async (id: string) =>
  (
    await temp.sql<
      { status: string }[]
    >`SELECT status::text AS status FROM library_assets WHERE id = ${id}`
  )[0]!.status;
const designStatus = async (id: string) =>
  (
    await temp.sql<
      { status: string }[]
    >`SELECT status::text AS status FROM studio_designs WHERE id = ${id}`
  )[0]!.status;
const trail = (assetId: string) =>
  temp.sql<{ from_status: string | null; to_status: string; actor_type: string }[]>`
    SELECT from_status::text, to_status::text, actor_type FROM library_asset_events
     WHERE asset_id = ${assetId} ORDER BY id`;
const serverEvents = (assetId: string) =>
  temp.sql<{ props: Record<string, unknown>; actor_type: string; forward_state: string }[]>`
    SELECT props, actor_type, forward_state FROM analytics_events
     WHERE name = 'library_asset_transitioned' AND entity_id = ${assetId}`;
const audits = (action: string, entityId: string) =>
  temp.sql<{ actor_type: string; reason: string | null }[]>`
    SELECT actor_type::text, reason FROM audit_log WHERE action = ${action} AND entity_id = ${entityId}`;

// ---- J-35 ---------------------------------------------------------------------------------------
describe('J-35 library expiry sweep (D-TC-50)', () => {
  it('expires a published asset whose own or licence expiry passed, hides its design, and runs with the switch off', async () => {
    await externalSwitch(false);
    const s = await source('tatva_editorial', 'Tatva editorial expiry');
    const live = await licence(s, { type: 'tatva-assignment' });
    const ending = await licence(s, { type: 'tatva-assignment', expiresAt: iso(60) });
    const own = await published({ sourceId: s, licenceId: live, assetExpiresAt: iso(60) });
    const byLicence = await published({ sourceId: s, licenceId: ending });
    const fresh = await published({ sourceId: s, licenceId: live, assetExpiresAt: iso(60 * 24) });
    const approvedOnly = await published({ sourceId: s, licenceId: live, assetExpiresAt: iso(60) });
    await temp.sql`UPDATE library_assets SET status = 'approved' WHERE id = ${approvedOnly.asset}`;
    // Time passes: the asset's own expiry, and the licence's (the guard lets it move earlier only).
    await temp.sql`UPDATE library_assets SET expires_at = now() - interval '1 minute'
                    WHERE id IN (${own.asset}, ${approvedOnly.asset})`;
    await temp.sql`UPDATE content_licences SET expires_at = now() - interval '1 minute' WHERE id = ${ending}`;

    const first = await runLibraryExpirySweep(temp.sql);
    expect(first).toEqual({ expired: 2, failed: 0 });
    for (const x of [own, byLicence]) {
      expect(await assetStatus(x.asset)).toBe('expired');
      expect(await designStatus(x.design)).toBe('hidden');
      expect((await trail(x.asset)).map((e) => [e.from_status, e.to_status, e.actor_type])).toEqual(
        [['published', 'expired', 'system']],
      );
      expect(await audits('library.transition', x.asset)).toEqual([
        {
          actor_type: 'system',
          reason: 'The asset or its licence passed its expiry date (J-35)',
        },
      ]);
      const sent = await serverEvents(x.asset);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        props: { asset_id: x.asset, from_status: 'published', to_status: 'expired' },
        actor_type: 'system',
        forward_state: 'never',
      });
    }
    // Untouched: an unexpired published asset, and an expired one that is not published.
    expect(await assetStatus(fresh.asset)).toBe('published');
    expect(await designStatus(fresh.design)).toBe('published');
    expect(await assetStatus(approvedOnly.asset)).toBe('approved');
    // A second run changes nothing.
    expect(await runLibraryExpirySweep(temp.sql)).toEqual({ expired: 0, failed: 0 });
    expect(await trail(own.asset)).toHaveLength(1);
  });
});

// ---- G-05: J-35 also takes expired items out of collections -------------------------------------
describe('J-35 hides collection items (G-05, 0071)', () => {
  it('a published library design in a live collection disappears from collection_items_visible once swept', async () => {
    await externalSwitch(true);
    const s = await source('tatva_editorial', 'Tatva editorial collections expiry');
    const lic = await licence(s, { type: 'tatva-assignment' });
    const x = await published({ sourceId: s, licenceId: lic, assetExpiresAt: iso(60) });
    const [staff] = await temp.sql<{ id: string }[]>`
      INSERT INTO staff (email, name, role) VALUES (${`curator-${randomUUID()}@example.test`}, 'Curator', 'ops') RETURNING id`;
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, status, published_at, created_by_staff_id)
      VALUES (${`expiry-${randomUUID().slice(0, 8)}`}, 'Living rooms to keep', 'live', now(), ${staff!.id}) RETURNING id`;
    const [item] = await temp.sql<{ id: string }[]>`
      INSERT INTO collection_items (collection_id, library_asset_id, position, added_by_staff_id)
      VALUES (${c!.id}, ${x.asset}, 0, ${staff!.id}) RETURNING id`;
    const shown = async () =>
      (await temp.sql`SELECT 1 FROM collection_items_visible WHERE item_id = ${item!.id}`).length;
    expect(await shown()).toBe(1);
    await temp.sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${x.asset}`;
    expect((await runLibraryExpirySweep(temp.sql)).expired).toBeGreaterThanOrEqual(1);
    expect(await shown()).toBe(0);
    // The row is kept (history); only the read hides it.
    expect((await temp.sql`SELECT 1 FROM collection_items WHERE id = ${item!.id}`).length).toBe(1);
  });
});

// ---- J-34 ---------------------------------------------------------------------------------------
describe('J-34 licence review, library extension (D-TC-50)', () => {
  it('with the switch on, sends assets on a licence past review back to under_review and hides their designs', async () => {
    const s = await source('tatva_editorial', 'Tatva editorial review');
    const due = await licence(s, { type: 'tatva-assignment', reviewDueAt: iso(-60) });
    const ok = await licence(s, { type: 'tatva-assignment' });
    const live = await published({ sourceId: s, licenceId: due });
    const approved = await published({ sourceId: s, licenceId: due });
    await temp.sql`UPDATE library_assets SET status = 'approved' WHERE id = ${approved.asset}`;
    const fine = await published({ sourceId: s, licenceId: ok });

    await externalSwitch(false);
    expect(await runLicenceReview(temp.sql)).toEqual({ skipped: 'disabled', held: 0 });
    expect(await assetStatus(live.asset)).toBe('published');

    await externalSwitch(true);
    try {
      const result = await runLicenceReview(temp.sql);
      expect(result.reviewed).toBe(2);
      expect(await assetStatus(live.asset)).toBe('under_review');
      expect(await designStatus(live.design)).toBe('hidden');
      expect(await assetStatus(approved.asset)).toBe('under_review');
      expect(await assetStatus(fine.asset)).toBe('published');
      expect(await designStatus(fine.design)).toBe('published');
      expect((await trail(live.asset)).map((e) => e.to_status)).toEqual(['under_review']);
      expect((await runLicenceReview(temp.sql)).reviewed).toBe(0);
    } finally {
      await externalSwitch(false);
    }
  });
});

// ---- J-36 ---------------------------------------------------------------------------------------
function item(id: string, bytes: Buffer, over: Partial<ProviderItem> = {}): ProviderItem {
  return {
    provider_asset_id: id,
    page_url: `https://fixture.example/photos/${id}`,
    author: 'Fixture author',
    licence_name: 'pixabay',
    width: 2000,
    height: 1500,
    fetch: () => Promise.resolve(bytes),
    ...over,
  };
}

let living: Buffer;
let kitchen: Buffer;
let small: Buffer;
beforeAll(async () => {
  living = await scene('living', 2000, 1500);
  kitchen = await scene('kitchen', 2000, 1500);
  small = await scene('kitchen', 1000, 750);
});

function importDeps(
  providers: Map<string, FixtureProvider>,
  env: LibraryImportDeps['env'] = { APP_ENV: 'test', NODE_ENV: 'test' },
) {
  const queued: string[] = [];
  const deps: LibraryImportDeps = {
    sql: temp.sql,
    storage,
    providers,
    env,
    enqueueProcess: (fileId) => {
      queued.push(fileId);
      return Promise.resolve();
    },
    log,
  };
  return { deps, queued };
}
const run = (
  over: Partial<LibraryImportData> & Pick<LibraryImportData, 'sourceId' | 'licenceId'>,
): LibraryImportData => ({
  runId: randomUUID(),
  queries: ['living room'],
  staffId: randomUUID(),
  ...over,
});

describe('J-36 library import on the fixture adapter (D-TC-51)', () => {
  it('refuses while features.licensed_content is off, and in production even with it on', async () => {
    const s = await source('licensed_provider', 'Fixture refusals');
    const l = await licence(s);
    const fixture = new FixtureProvider('fixture', [item('r1', living)]);
    const providers = new Map([['fixture refusals', fixture]]);
    await externalSwitch(false);
    const off = await runLibraryImport(
      importDeps(providers).deps,
      run({ sourceId: s, licenceId: l }),
    );
    expect(off).toMatchObject({ refused: 'licensed_content_off', stored: 0 });
    await externalSwitch(true);
    try {
      for (const env of [
        { APP_ENV: 'production' },
        { APP_ENV: 'staging', NODE_ENV: 'production' },
        { APP_ENV: 'staging', RAILWAY_ENVIRONMENT_NAME: 'production' },
      ]) {
        const res = await runLibraryImport(
          importDeps(providers, env).deps,
          run({ sourceId: s, licenceId: l }),
        );
        expect(res).toMatchObject({ refused: 'production', stored: 0 });
      }
    } finally {
      await externalSwitch(false);
    }
    // The provider was never asked anything; one audit row per refused run.
    expect(fixture.calls).toEqual([]);
    const rows = await temp.sql<{ after: { refused?: string } }[]>`
      SELECT after FROM audit_log WHERE action = 'library.import_run' AND entity_id = ${s}`;
    expect(rows.map((r) => r.after.refused)).toEqual([
      'licensed_content_off',
      'production',
      'production',
      'production',
    ]);
  });

  it('refuses unusable licences, other sources, a never-list provider and a source with no adapter', async () => {
    await externalSwitch(true);
    try {
      const s = await source('licensed_provider', 'Fixture licences');
      const fixture = new FixtureProvider('fixture', [item('x1', living)]);
      const providers = new Map([['fixture licences', fixture]]);
      const cases: [Promise<string>, string][] = [
        [licence(s, { hotlink: true }), 'licence_hotlink_only'],
        [licence(s, { display: false }), 'licence_display_not_allowed'],
        [licence(s, { commercial: false }), 'licence_commercial_not_allowed'],
        [licence(s, { type: 'written-licence' }), 'licence_type_not_allowed'],
        [licence(s, { type: 'tatva-commission' }), 'licence_type_not_allowed'],
        [licence(s, { startsAt: iso(60 * 24) }), 'licence_not_started'],
        [licence(await source('licensed_provider', 'Another provider')), 'licence_source_mismatch'],
      ];
      for (const [l, reason] of cases) {
        const res = await runLibraryImport(
          importDeps(providers).deps,
          run({ sourceId: s, licenceId: await l }),
        );
        expect(res.refused, reason).toBe(reason);
      }
      const editorial = await source('tatva_editorial', 'Fixture editorial');
      const res = await runLibraryImport(
        importDeps(new Map([['fixture editorial', fixture]])).deps,
        run({ sourceId: editorial, licenceId: await licence(editorial) }),
      );
      expect(res.refused).toBe('source_not_provider');
      const never = await source('licensed_provider', 'Mirror photos');
      const mirror = new FixtureProvider('pinterest-mirror', [item('m1', living)]);
      expect(
        (
          await runLibraryImport(
            importDeps(new Map([['mirror photos', mirror]])).deps,
            run({ sourceId: never, licenceId: await licence(never) }),
          )
        ).refused,
      ).toBe('never_list');
      const orphan = await source('licensed_provider', 'No adapter photos');
      expect(
        (
          await runLibraryImport(
            importDeps(new Map()).deps,
            run({ sourceId: orphan, licenceId: await licence(orphan) }),
          )
        ).refused,
      ).toBe('no_adapter');
      expect(fixture.calls).toEqual([]);
      expect(mirror.calls).toEqual([]);
    } finally {
      await externalSwitch(false);
    }
  });

  it('stores holder-owned files and uploaded assets with provenance, holds duplicates, publishes nothing', async () => {
    await temp.sql`UPDATE settings SET value = value || '{"library_import_per_hour":100}'::jsonb WHERE key = 'limits.rate'`;
    await externalSwitch(true);
    try {
      const s = await source('licensed_provider', 'Fixture store');
      const l = await licence(s);
      const fixture = new FixtureProvider('fixture', [
        item('a1', living),
        item('a1', living), // the same provider id twice in one run
        item('a2', living), // the same bytes under another id: a sha256 duplicate
        item('a3', kitchen),
        item('a4', kitchen, { licence_name: 'unsplash' }), // another licence: skipped
      ]);
      const { deps, queued } = importDeps(new Map([['fixture store', fixture]]));
      const res = await runLibraryImport(deps, run({ sourceId: s, licenceId: l }));
      expect(res).toMatchObject({ stored: 3, duplicates: 2, skipped: 1, failed: 0 });
      expect(res.refused).toBeUndefined();

      const assets = await temp.sql<
        {
          id: string;
          status: string;
          provider_asset_id: string;
          file_id: string;
          studio_design_id: string | null;
          quality: {
            duplicate_of?: string;
            provenance: { query: string; page_url: string; run_id: string };
          };
        }[]
      >`SELECT id, status::text AS status, provider_asset_id, file_id, studio_design_id, quality
          FROM library_assets WHERE source_id = ${s} ORDER BY provider_asset_id`;
      expect(assets.map((a) => [a.provider_asset_id, a.status])).toEqual([
        ['a1', 'uploaded'],
        ['a2', 'uploaded'],
        ['a3', 'uploaded'],
      ]);
      expect(assets.every((a) => a.studio_design_id === null)).toBe(true);
      expect(assets[0]!.quality.provenance).toMatchObject({
        query: 'living room',
        page_url: 'https://fixture.example/photos/a1',
        run_id: res.run_id,
      });
      expect(assets[1]!.quality.duplicate_of).toBe(assets[0]!.file_id);
      expect(assets[0]!.quality.duplicate_of).toBeUndefined();
      expect(queued.sort()).toEqual(assets.map((a) => a.file_id).sort());

      const files = await temp.sql<
        {
          owner_user_id: string;
          purpose: string;
          source_kind: string;
          sha256: string;
          rights: Record<string, unknown>;
        }[]
      >`SELECT owner_user_id, purpose::text AS purpose, source_kind, sha256, rights FROM files
         WHERE id = ${assets[0]!.file_id}`;
      expect(files[0]).toMatchObject({
        owner_user_id: LIBRARY_HOLDER_USER_ID,
        purpose: 'library_asset',
        source_kind: 'licensed',
        sha256: createHash('sha256').update(living).digest('hex'),
      });
      expect(files[0]!.rights).toMatchObject({
        licence_id: 'pixabay',
        licence_record_id: l,
        source_url: 'https://fixture.example/photos/a1',
        source_id: 'a1',
        author: 'Fixture author',
        attribution_text: 'Image from the fixture provider',
      });
      expect((await trail(assets[0]!.id)).map((e) => [e.from_status, e.to_status])).toEqual([
        [null, 'licensed'],
        ['licensed', 'uploaded'],
      ]);
      expect(await serverEvents(assets[0]!.id)).toHaveLength(1);

      // A second run: every provider id is already known.
      const again = await runLibraryImport(deps, run({ sourceId: s, licenceId: l }));
      expect(again).toMatchObject({ stored: 0, duplicates: 4, skipped: 1 });
    } finally {
      await externalSwitch(false);
    }
  });

  it('takes the cap from library.import and the pace from limits.rate', async () => {
    await externalSwitch(true);
    try {
      const s = await source('licensed_provider', 'Fixture cap');
      const l = await licence(s);
      const items = [];
      for (let i = 0; i < 4; i += 1)
        items.push(item(`c${i}`, await scene('kitchen', 1800 + i, 1350)));
      const { deps } = importDeps(
        new Map([['fixture cap', new FixtureProvider('fixture', items)]]),
      );
      await setting('library.import', { max_per_run: 2 });
      expect((await runLibraryImport(deps, run({ sourceId: s, licenceId: l }))).stored).toBe(2);
      // The run's own cap applies when smaller.
      await setting('library.import', { max_per_run: 20 });
      expect(
        (await runLibraryImport(deps, run({ sourceId: s, licenceId: l, cap: 1 }))).stored,
      ).toBe(1);
      // Pace: as many runs as the setting allows in an hour, then refused.
      const [ran] = await temp.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM audit_log
         WHERE action = 'library.import_run' AND created_at > now() - interval '1 hour'
           AND after ->> 'refused' IS NULL`;
      await temp.sql`UPDATE settings SET value = value || ${JSON.stringify({ library_import_per_hour: ran!.n })}::jsonb
                      WHERE key = 'limits.rate'`;
      expect((await runLibraryImport(deps, run({ sourceId: s, licenceId: l }))).refused).toBe(
        'pace',
      );
    } finally {
      await temp.sql`UPDATE settings SET value = value || '{"library_import_per_hour":1}'::jsonb WHERE key = 'limits.rate'`;
      await externalSwitch(false);
    }
  });
});

// ---- J-12 ---------------------------------------------------------------------------------------
describe('J-12 library additions (D-TC-54)', () => {
  const deps = () => ({ sql: temp.sql, storage, moderator: approve, log });
  const fileStatus = async (id: string) =>
    (
      await temp.sql<{ moderation_status: string; scan_status: string }[]>`
        SELECT moderation_status::text, scan_status::text FROM files WHERE id = ${id}`
    )[0]!;

  it('moves a clean, large enough library file to metadata_pending; holds a small one with too_small', async () => {
    await temp.sql`UPDATE settings SET value = value || '{"library_import_per_hour":100}'::jsonb WHERE key = 'limits.rate'`;
    await externalSwitch(true);
    let assets: { id: string; file_id: string; provider_asset_id: string }[] = [];
    try {
      const s = await source('licensed_provider', 'Fixture media');
      const l = await licence(s);
      const fixture = new FixtureProvider('fixture', [
        item('big', await scene('living', 2000, 1500)),
        item('small', small, { width: 1000, height: 750 }),
      ]);
      const { deps: d } = importDeps(new Map([['fixture media', fixture]]));
      expect((await runLibraryImport(d, run({ sourceId: s, licenceId: l }))).stored).toBe(2);
      assets = await temp.sql`
        SELECT id, file_id, provider_asset_id FROM library_assets WHERE source_id = ${s}
         ORDER BY provider_asset_id`;
    } finally {
      await externalSwitch(false);
    }
    const [big, tiny] = assets as [(typeof assets)[0], (typeof assets)[0]];
    expect(await processFile(deps(), big.file_id)).toMatchObject({
      result: 'processed',
      moderation: 'pending',
    });
    expect(await fileStatus(big.file_id)).toEqual({
      moderation_status: 'pending',
      scan_status: 'clean',
    });
    expect(await assetStatus(big.id)).toBe('metadata_pending');
    expect((await trail(big.id)).map((e) => e.to_status)).toEqual([
      'licensed',
      'uploaded',
      'metadata_pending',
    ]);

    expect(await processFile(deps(), tiny.file_id)).toMatchObject({ moderation: 'flagged' });
    expect(await assetStatus(tiny.id)).toBe('uploaded');
    const [held] = await temp.sql<{ after: { reasons: string[] } }[]>`
      SELECT after FROM audit_log WHERE action = 'media.held_on_upload' AND entity_id = ${tiny.file_id}`;
    expect(held!.after.reasons).toContain('too_small');
  });

  it('holds a re-upload of taken-down bytes and marks the asset so approval waits for staff (D-TC-53)', async () => {
    await temp.sql`UPDATE settings SET value = value || '{"library_import_per_hour":100}'::jsonb WHERE key = 'limits.rate'`;
    await externalSwitch(true);
    let asset: { id: string; file_id: string } | undefined;
    try {
      const s = await source('licensed_provider', 'Fixture reupload');
      const l = await licence(s);
      const fixture = new FixtureProvider('fixture', [
        item('again', await scene('kitchen', 2000, 1500)),
      ]);
      const { deps: d } = importDeps(new Map([['fixture reupload', fixture]]));
      await runLibraryImport(d, run({ sourceId: s, licenceId: l }));
      [asset] = await temp.sql<{ id: string; file_id: string }[]>`
        SELECT id, file_id FROM library_assets WHERE source_id = ${s}`;
    } finally {
      await externalSwitch(false);
    }
    // The same bytes were taken down after the import stored them (a resolved removal request).
    const [file] = await temp.sql<{ sha256: string }[]>`
      SELECT sha256 FROM files WHERE id = ${asset!.file_id}`;
    const [req] = await temp.sql<{ id: string }[]>`
      INSERT INTO removal_requests (target_kind, target_id, kind, received_at, due_at, status,
                                    acknowledged_at, resolved_at, resolution)
      VALUES ('file', ${randomUUID()}, 'rights_holder', now(), now() + interval '1 day', 'resolved',
              now(), now(), 'removed')
      RETURNING id`;
    await temp.sql`
      INSERT INTO removed_fingerprints (sha256, removal_request_id) VALUES (${file!.sha256}, ${req!.id})`;
    expect(await processFile(deps(), asset!.file_id)).toMatchObject({ moderation: 'flagged' });
    const [held] = await temp.sql<{ after: { reasons: string[] } }[]>`
      SELECT after FROM audit_log WHERE action = 'media.held_on_upload' AND entity_id = ${asset!.file_id}`;
    expect(held!.after.reasons).toContain('removed_fingerprint');
    // Staff approval approves the file, so the mark is what holds it: approve refuses `duplicate`.
    const [fp] = await temp.sql<{ id: string }[]>`
      SELECT id FROM removed_fingerprints WHERE removal_request_id = ${req!.id}`;
    const [q] = await temp.sql<{ quality: { duplicate_of?: string } }[]>`
      SELECT quality FROM library_assets WHERE id = ${asset!.id}`;
    expect(q!.quality.duplicate_of).toBe(`removed:${fp!.id}`);
  });

  it('compares a library file with library and portfolio files by pHash and marks the asset', async () => {
    await temp.sql`UPDATE settings SET value = value || '{"library_import_per_hour":100}'::jsonb WHERE key = 'limits.rate'`;
    await externalSwitch(true);
    const original = await scene('living', 2100, 1575);
    let assets: { id: string; file_id: string; provider_asset_id: string }[] = [];
    try {
      const s = await source('licensed_provider', 'Fixture phash');
      const l = await licence(s);
      const fixture = new FixtureProvider('fixture', [
        item('p1', original),
        item('p2', await resaved(original)),
      ]);
      const { deps: d } = importDeps(new Map([['fixture phash', fixture]]));
      await runLibraryImport(d, run({ sourceId: s, licenceId: l }));
      assets = await temp.sql`
        SELECT id, file_id, provider_asset_id FROM library_assets WHERE source_id = ${s}
         ORDER BY provider_asset_id`;
    } finally {
      await externalSwitch(false);
    }
    const [first, near] = assets as [(typeof assets)[0], (typeof assets)[0]];
    await processFile(deps(), first.file_id);
    await processFile(deps(), near.file_id);
    const [q] = await temp.sql<{ quality: { duplicate_of?: string } }[]>`
      SELECT quality FROM library_assets WHERE id = ${near.id}`;
    // The same drawing was imported earlier in this suite too, so the oldest match is named; the
    // near copy's own original is among the matches.
    expect(q!.quality.duplicate_of).toBeDefined();
    expect(q!.quality.duplicate_of).not.toBe(near.file_id);
    const [row] = await temp.sql<{ after: { matches: string[]; asset_id: string } }[]>`
      SELECT after FROM audit_log
       WHERE action = 'library.duplicate_suspected' AND entity_id = ${near.file_id}`;
    expect(row!.after.matches).toContain(first.file_id);
    expect(row!.after.asset_id).toBe(near.id);
  });
});
