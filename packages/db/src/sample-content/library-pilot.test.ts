import { Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LIBRARY_HOLDER_USER_ID } from '../schema';
import { createTempDatabase } from '../testing/temp-database';
import {
  assertPilotEnvironment,
  LibraryPilotRefused,
  PILOT_ATTRIBUTION,
  PILOT_PROVIDER_ID,
  runLibraryPilot,
  STAGING_CONSOLE_HOST,
  STAGING_PUBLIC_HOST,
} from './library-pilot';

/**
 * The staging library pilot (TC3.5, D-TC-56): the guard refuses every environment and host but
 * staging (tests pass the test escape, as the sample content does), the run is idempotent, ends with
 * one published Tatva editorial design that the member rule (`library_designs_eligible`) shows, and
 * never reaches the network.
 */

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let storage: Storage;
const TEST_ENV = { APP_ENV: 'test' };
const STAGING = {
  APP_ENV: 'staging',
  RAILWAY_ENVIRONMENT_NAME: 'staging',
  ADMIN_ORIGINS: `https://${STAGING_CONSOLE_HOST}`,
  PUBLIC_WEB_URL: `https://${STAGING_PUBLIC_HOST}`,
};
const fetchSpy = vi.fn(() => Promise.reject(new Error('no network in the pilot test')));

beforeAll(async () => {
  vi.stubGlobal('fetch', fetchSpy);
  temp = await createTempDatabase();
  storage = new Storage({
    APP_ENV: 'test',
    S3_PROVIDER: 'railway',
    S3_REGION: 'ap-south-1',
    S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
    S3_FORCE_PATH_STYLE: true,
    S3_PRIVATE_BUCKET: 'tatva-test-private',
    S3_MEDIA_BUCKET: 'tatva-test-media',
    S3_ACCESS_KEY_ID: 'tatva-local',
    S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
  });
  await storage.ensureBuckets();
}, 120_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await temp?.drop();
});

const counts = async () =>
  (
    await temp.sql<
      {
        assets: number;
        files: number;
        designs: number;
        events: number;
        licences: number;
        sources: number;
      }[]
    >`
      SELECT (SELECT count(*)::int FROM library_assets) AS assets,
             (SELECT count(*)::int FROM files WHERE purpose = 'library_asset') AS files,
             (SELECT count(*)::int FROM studio_designs WHERE source_kind = 'licensed') AS designs,
             (SELECT count(*)::int FROM library_asset_events) AS events,
             (SELECT count(*)::int FROM content_licences) AS licences,
             (SELECT count(*)::int FROM content_sources) AS sources`
  )[0]!;

describe('the pilot guard', () => {
  it('accepts the staging api service only', () => {
    expect(() => assertPilotEnvironment(STAGING)).not.toThrow();
    // PUBLIC_WEB_URL may be unset; the console host is still required.
    const { PUBLIC_WEB_URL: _, ...noWeb } = STAGING;
    expect(() => assertPilotEnvironment(noWeb)).not.toThrow();
  });

  it.each([
    ['production', { ...STAGING, APP_ENV: 'production' }],
    ['development', { ...STAGING, APP_ENV: 'development' }],
    ['no APP_ENV', { ...STAGING, APP_ENV: undefined }],
    ['test without the escape', { ...STAGING, APP_ENV: 'test' }],
    ['the production Railway environment', { ...STAGING, RAILWAY_ENVIRONMENT_NAME: 'production' }],
    ['outside Railway', { ...STAGING, RAILWAY_ENVIRONMENT_NAME: undefined }],
    ['no console host', { ...STAGING, ADMIN_ORIGINS: undefined }],
    ['the production console', { ...STAGING, ADMIN_ORIGINS: 'https://admin.tatva.in' }],
    ['a local console', { ...STAGING, ADMIN_ORIGINS: 'http://admin.localhost:3000' }],
    [
      'the old staging console',
      { ...STAGING, ADMIN_ORIGINS: 'https://edge-admin-staging-19d3.up.railway.app' },
    ],
    [
      'a second console beside staging',
      { ...STAGING, ADMIN_ORIGINS: `https://${STAGING_CONSOLE_HOST}, https://admin.tatva.in` },
    ],
    ['the production public host', { ...STAGING, PUBLIC_WEB_URL: 'https://tatva.in' }],
    ['an unreadable host', { ...STAGING, ADMIN_ORIGINS: 'not a url' }],
  ])('refuses %s', (_name, env) => {
    expect(() => assertPilotEnvironment(env)).toThrow(LibraryPilotRefused);
  });

  it('the test escape needs APP_ENV=test and the flag', () => {
    expect(() => assertPilotEnvironment(TEST_ENV, { allowTestDatabase: true })).not.toThrow();
    expect(() => assertPilotEnvironment(TEST_ENV)).toThrow(LibraryPilotRefused);
    expect(() =>
      assertPilotEnvironment({ ...STAGING, APP_ENV: 'production' }, { allowTestDatabase: true }),
    ).toThrow(LibraryPilotRefused);
  });

  it('refuses before writing anything, and never names a secret', async () => {
    const before = await counts();
    const err = await runLibraryPilot(temp.sql, storage, {
      env: {
        ...STAGING,
        ADMIN_ORIGINS: 'https://admin.tatva.in',
        DATABASE_URL: 'postgres://u:pw-secret@h/db',
      },
    }).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err).toBeInstanceOf(LibraryPilotRefused);
    expect(err!.message).not.toContain('pw-secret');
    expect(await counts()).toEqual(before);
  });
});

describe('the pilot run', () => {
  it('publishes one Tatva editorial design along the graph, as the system actor', async () => {
    const r = await runLibraryPilot(temp.sql, storage, {
      env: TEST_ENV,
      allowTestDatabase: true,
    });
    expect(r).toMatchObject({ created: true, status: 'published' });
    expect(r.moves).toEqual([
      'uploaded',
      'metadata_pending',
      'under_review',
      'approved',
      'published',
    ]);

    const [design] = await temp.sql<
      { is_seed: boolean; status: string; attribution: { label: string; source_ref: string } }[]
    >`SELECT is_seed, status::text, attribution FROM studio_designs WHERE id = ${r.designId}`;
    expect(design).toMatchObject({
      is_seed: true,
      status: 'published',
      attribution: { label: 'tatva_editorial', source_ref: PILOT_PROVIDER_ID },
    });
    // The member rule shows it with the external switch off (a Tatva-owned file).
    const eligible = await temp.sql<{ attribution_text: string; channel: string }[]>`
      SELECT attribution_text, channel::text FROM library_designs_eligible WHERE design_id = ${r.designId}`;
    expect(eligible).toEqual([{ attribution_text: PILOT_ATTRIBUTION, channel: 'tatva_editorial' }]);
    const [file] = await temp.sql<
      { owner_user_id: string; source_kind: string; variants: Record<string, string> }[]
    >`
      SELECT f.owner_user_id, f.source_kind, f.variants FROM files f
        JOIN library_assets a ON a.file_id = f.id WHERE a.id = ${r.assetId}`;
    expect(file).toMatchObject({
      owner_user_id: LIBRARY_HOLDER_USER_ID,
      source_kind: 'tatva_owned',
    });
    expect(await storage.head(file!.variants.display!)).toBeTruthy();

    const trail = await temp.sql<
      { from_status: string | null; to_status: string; actor_type: string }[]
    >`
      SELECT from_status::text, to_status::text, actor_type FROM library_asset_events
       WHERE asset_id = ${r.assetId} ORDER BY id`;
    expect(trail.map((e) => e.to_status)).toEqual([
      'licensed',
      'uploaded',
      'metadata_pending',
      'under_review',
      'approved',
      'published',
    ]);
    expect(new Set(trail.map((e) => e.actor_type))).toEqual(new Set(['system']));
    const [audits] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log
       WHERE entity_id = ${r.assetId} AND actor_type = 'system' AND reason LIKE 'Staging library pilot%'`;
    expect(audits!.n).toBe(6);
    const [events] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events
       WHERE name = 'library_asset_transitioned' AND entity_id = ${r.assetId}`;
    expect(events!.n).toBe(5);
  });

  it('is idempotent: a second run finds the asset and changes nothing', async () => {
    const before = await counts();
    const again = await runLibraryPilot(temp.sql, storage, {
      env: TEST_ENV,
      allowTestDatabase: true,
    });
    expect(again).toMatchObject({ created: false, status: 'published', moves: [] });
    expect(await counts()).toEqual(before);
    expect(before).toMatchObject({ assets: 1, files: 1, designs: 1, licences: 1, sources: 1 });
  });

  it('carries on from where a cut-short run stopped, and never brings back a removed asset', async () => {
    const [a] = await temp.sql<{ id: string; studio_design_id: string }[]>`
      SELECT id, studio_design_id FROM library_assets WHERE provider_asset_id = ${PILOT_PROVIDER_ID}`;
    // Rewind to approved, as if the last move had failed (the design hidden, as a move away does).
    await temp.sql`UPDATE studio_designs SET status = 'hidden' WHERE id = ${a!.studio_design_id}`;
    await temp.sql`UPDATE library_assets SET status = 'approved' WHERE id = ${a!.id}`;
    const resumed = await runLibraryPilot(temp.sql, storage, {
      env: TEST_ENV,
      allowTestDatabase: true,
    });
    expect(resumed).toMatchObject({ created: false, status: 'published', moves: ['published'] });
    expect(resumed.designId).toBe(a!.studio_design_id);

    await temp.sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${a!.id}`;
    await expect(
      runLibraryPilot(temp.sql, storage, { env: TEST_ENV, allowTestDatabase: true }),
    ).rejects.toThrow(LibraryPilotRefused);
  });

  it('never reached the network', () => {
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
