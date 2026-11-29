import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LIBRARY_HOLDER_USER_ID } from './index';
import { createTempDatabase } from './testing/temp-database';

/**
 * Migration 0094 (Scenario 2 W0.06, AD-S2-07): `design_assets` refuses a row past
 * awaiting_permission without a right and a publish whose right does not allow display;
 * `asset_rights_v` reads false wherever a source records no right; grants.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let sourceId: string;
let catalogueSourceId: string;

const file = async () => {
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
    VALUES (${LIBRARY_HOLDER_USER_ID}, 'design_asset', 'incoming/' || gen_random_uuid(),
            'model/gltf-binary', 1000)
    RETURNING id`;
  return f!.id;
};

const licence = async (o: {
  type?: string;
  display: boolean;
  others?: boolean;
  expiresAt?: string | null;
}) => {
  const all = o.others ?? false;
  const [l] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                  allowed_commercial, allowed_edit, attribution_required,
                                  starts_at, expires_at, review_due_at)
    VALUES (${sourceId}, ${o.type ?? 'cc0'}, 'TEST FIXTURE holder', ${o.display}, ${all}, ${all},
            false, now() - interval '10 days', ${o.expiresAt ?? null}, now() + interval '1 year')
    RETURNING id`;
  return l!.id;
};

const permission = async () => {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
                                              allow_display, allow_download, allow_transform,
                                              allow_commercial)
    VALUES (${catalogueSourceId}, 'TEST FIXTURE granter', current_date - 5,
            'TEST FIXTURE evidence', true, true, true, true)
    RETURNING id`;
  return p!.id;
};

const asset = (o: {
  fileId: string;
  status: string;
  licenceId?: string | null;
  permissionId?: string | null;
  kind?: string;
}) => temp.sql<{ id: string }[]>`
  INSERT INTO design_assets (kind, status, title, file_id, source_id, licence_id, permission_id,
                             owner_kind, owner_id, validation, published_at)
  VALUES (${o.kind ?? 'material'}, ${o.status}::library_asset_status, 'TEST FIXTURE asset',
          ${o.fileId}, ${o.licenceId ? sourceId : null}, ${o.licenceId ?? null},
          ${o.permissionId ?? null}, 'tatva', ${LIBRARY_HOLDER_USER_ID},
          ${o.kind === 'model' ? 'passed' : 'not_required'},
          CASE WHEN ${o.status} = 'published' THEN now() END)
  RETURNING id`;

const rights = async (fileId: string) => {
  const [r] = await temp.sql<Record<string, unknown>[]>`
    SELECT store, asset_kind, display, download, commercial, edit_or_transform, redistribution,
           ai_use, ai_training, current, rights_ref
      FROM asset_rights_v WHERE file_id = ${fileId}`;
  return r!;
};

beforeAll(async () => {
  temp = await createTempDatabase();
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('licensed_provider', 'TEST FIXTURE textures')
    RETURNING id`;
  sourceId = s!.id;
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name) VALUES ('tatva_own', 'TEST FIXTURE own') RETURNING id`;
  catalogueSourceId = c!.id;
});
afterAll(async () => temp?.drop());

describe('0094 design assets', () => {
  it('adds the redistribution rights, default false, and the design_asset file purpose', async () => {
    const cols = await temp.sql<{ table_name: string; column_default: string }[]>`
      SELECT table_name, column_default FROM information_schema.columns
       WHERE (table_name, column_name) IN (('content_licences', 'allowed_redistribution'),
                                           ('catalogue_source_permissions', 'allow_redistribution'))
       ORDER BY table_name`;
    expect(cols.map((c) => c.column_default)).toEqual(['false', 'false']);
    const [e] = await temp.sql<{ ok: boolean }[]>`
      SELECT 'design_asset' = ANY (enum_range(NULL::file_purpose)::text[]) AS ok`;
    expect(e!.ok).toBe(true);
  });

  it('refuses a row past awaiting_permission with no licence or permission (CHECK)', async () => {
    const f = await file();
    await expect(asset({ fileId: f, status: 'under_review' })).rejects.toThrow(
      /design_assets_rights_ck/,
    );
    await expect(asset({ fileId: f, status: 'awaiting_permission' })).resolves.toHaveLength(1);
  });

  it('refuses a publish whose licence does not allow display, or has expired (trigger)', async () => {
    const none = await licence({ type: 'purchased-unverified', display: false });
    await expect(
      asset({ fileId: await file(), status: 'published', licenceId: none }),
    ).rejects.toThrow(/RIGHTS_REQUIRED/);
    const expired = await licence({
      display: true,
      expiresAt: new Date(Date.now() - 86_400_000).toISOString(),
    });
    await expect(
      asset({ fileId: await file(), status: 'published', licenceId: expired }),
    ).rejects.toThrow(/RIGHTS_REQUIRED/);
    const ok = await licence({ display: true });
    await expect(
      asset({ fileId: await file(), status: 'published', licenceId: ok }),
    ).resolves.toHaveLength(1);
    // An update into published is held to the same rule.
    const [row] = await asset({ fileId: await file(), status: 'under_review', licenceId: none });
    await expect(
      temp.sql`UPDATE design_assets SET status = 'published', published_at = now() WHERE id = ${row!.id}`,
    ).rejects.toThrow(/RIGHTS_REQUIRED/);
  });

  it('refuses any permission on a purchased-unverified licence', async () => {
    await expect(licence({ type: 'purchased-unverified', display: true })).rejects.toThrow(
      /content_licences_unverified_ck/,
    );
  });

  it('keeps the redistribution right immutable on licences and permissions', async () => {
    const l = await licence({ display: true });
    await expect(
      temp.sql`UPDATE content_licences SET allowed_redistribution = true WHERE id = ${l}`,
    ).rejects.toThrow(/immutable/);
    const p = await permission();
    await expect(
      temp.sql`UPDATE catalogue_source_permissions SET allow_redistribution = true WHERE id = ${p}`,
    ).rejects.toThrow(/never edited/);
  });

  it('reads false for every right a source does not record (AC-03)', async () => {
    const p = await permission();
    const f = await file();
    await asset({ fileId: f, status: 'published', permissionId: p, kind: 'model' });
    // The permission allows display, download, transform and commercial use; it records no Tatva AI
    // use and no redistribution, so both read false.
    expect(await rights(f)).toMatchObject({
      store: 'design_assets',
      asset_kind: 'model',
      display: true,
      download: true,
      commercial: true,
      edit_or_transform: true,
      redistribution: false,
      ai_use: false,
      ai_training: false,
      current: true,
      rights_ref: `permission:${p}`,
    });
    // A licence records no download.
    const l = await licence({ display: true, others: true });
    const g = await file();
    await asset({ fileId: g, status: 'published', licenceId: l });
    expect(await rights(g)).toMatchObject({ display: true, download: false, commercial: true });
    // No right at all: everything false, not current.
    const n = await file();
    await asset({ fileId: n, status: 'awaiting_permission' });
    expect(await rights(n)).toMatchObject({
      display: false,
      download: false,
      commercial: false,
      edit_or_transform: false,
      redistribution: false,
      ai_use: false,
      ai_training: false,
      current: false,
      rights_ref: null,
    });
  });

  it('reads a revoked permission as not current', async () => {
    const p = await permission();
    const f = await file();
    await asset({ fileId: f, status: 'awaiting_permission', permissionId: p });
    await temp.sql`UPDATE catalogue_source_permissions
                      SET revoked_at = now(), revoked_reason = 'TEST FIXTURE revoked' WHERE id = ${p}`;
    expect(await rights(f)).toMatchObject({ display: true, current: false });
  });

  it('never blocks an unrelated update of a published row whose right has since lapsed', async () => {
    const p = await permission();
    const f = await file();
    const [a] = await asset({ fileId: f, status: 'published', permissionId: p, kind: 'model' });
    await temp.sql`UPDATE catalogue_source_permissions
                      SET revoked_at = now(), revoked_reason = 'TEST FIXTURE lapsed' WHERE id = ${p}`;
    await expect(
      temp.sql`UPDATE design_assets SET title = 'TEST FIXTURE renamed', created_by_user = NULL
                WHERE id = ${a!.id}`,
    ).resolves.toBeDefined();
    // A move into published (or a new right) is still judged.
    await temp.sql`UPDATE design_assets SET status = 'under_review' WHERE id = ${a!.id}`;
    await expect(
      temp.sql`UPDATE design_assets SET status = 'published' WHERE id = ${a!.id}`,
    ).rejects.toThrow(/RIGHTS_REQUIRED/);
  });

  it('allows one live upload per variant slot', async () => {
    const [idx] = await temp.sql<{ def: string }[]>`
      SELECT indexdef AS def FROM pg_indexes WHERE indexname = 'design_assets_slot_uq'`;
    expect(idx!.def).toContain('UNIQUE');
  });

  it('grants members read of the view and design assets, never a write of status', async () => {
    const [g] = await temp.sql<Record<string, boolean>[]>`
      SELECT has_table_privilege('tatva_app', 'asset_rights_v', 'SELECT') AS app_view,
             has_table_privilege('tatva_ai', 'asset_rights_v', 'SELECT') AS ai_view,
             has_column_privilege('tatva_app', 'design_assets', 'title', 'SELECT') AS app_title,
             has_column_privilege('tatva_app', 'design_assets', 'created_by_staff', 'SELECT') AS app_staff,
             has_table_privilege('tatva_app', 'design_assets', 'UPDATE') AS app_update,
             has_table_privilege('tatva_admin', 'design_assets', 'UPDATE') AS admin_update,
             has_column_privilege('tatva_worker', 'design_assets', 'validation', 'UPDATE') AS worker_validation,
             has_column_privilege('tatva_worker', 'design_assets', 'licence_id', 'UPDATE') AS worker_licence,
             has_table_privilege('tatva_worker', 'catalogue_variant_assets', 'INSERT') AS worker_slot,
             has_table_privilege('tatva_app', 'design_assets', 'DELETE') AS app_delete`;
    expect(g).toEqual({
      app_view: true,
      ai_view: true,
      app_title: true,
      app_staff: false,
      app_update: false,
      admin_update: true,
      worker_validation: true,
      worker_licence: false,
      worker_slot: true,
      app_delete: false,
    });
  });
});
