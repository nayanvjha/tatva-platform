import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ADMIN_CLI_COMMANDS, ADMIN_OPS_ROUTES } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dataResolve } from '../src/cli/data';
import { RouteCatalogue } from '../src/common/access/route-catalogue';
import { createHarness, type Harness } from './harness';
import { memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Audit coverage (P14 7.10, P14.7-2; ADMIN-006, ADMIN-007, ADMIN-021). Each staff write and private
 * read in the core matrix and the CLI table names its audit actions; this suite proves that every one
 * of them is written by the API and asserted, with its reason, by a behaviour test, and that the
 * audit log takes no edit or removal from any database role.
 */
let h: Harness;
const API = join(__dirname, '..');

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
});
afterAll(async () => {
  await h?.close();
});

const ACTIONS = [
  ...new Set([...ADMIN_OPS_ROUTES, ...ADMIN_CLI_COMMANDS].flatMap((r) => [...r.audit])),
].sort();

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(join(dir, e.name))
      : /\.ts$/.test(e.name)
        ? [readFileSync(join(dir, e.name), 'utf8')]
        : [],
  );
}

describe('every audited staff action (ADMIN-006)', () => {
  it('lists the 35 actions of the matrix and the CLI (PR1.4 added project.list and project.view; G-24 the four credits actions; G-26 the two job-failure actions; the G-25 provider check; W0.03 the home-link view and link; W4.01 the overdue-snags view)', () => {
    expect(ACTIONS).toHaveLength(35);
  });

  it('is written by the API', () => {
    const src = sources(join(API, 'src')).join('\n');
    expect(ACTIONS.filter((a) => !src.includes(`'${a}'`))).toEqual([]);
  });

  it('is asserted by a behaviour test that reads the audit row', () => {
    // Includes this file, whose manual-completion case below covers the one CLI action no other suite reaches.
    const tests = readdirSync(join(API, 'test'))
      .filter((f) => f.endsWith('.e2e.test.ts'))
      .map((f) => readFileSync(join(API, 'test', f), 'utf8'))
      .join('\n');
    expect(ACTIONS.filter((a) => !tests.includes(a))).toEqual([]);
  });
});

describe('data_request.complete_manual (08 §4.7.2)', () => {
  it('writes its audit row with the staff reason', async () => {
    await staffSession(h, 'audit-super@tatva.test', 'super_admin');
    const m = await memberFactory(h, '97770')('Erased Member', 'homeowner');
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO data_requests (user_id, kind, status, requested_at, execute_after, exception_note)
      VALUES (${m.userId}, 'deletion', 'exception', now() - interval '40 days',
              now() - interval '10 days', 'storage step failed')
      RETURNING id`;
    // What J-10 leaves: an erased row (users_deleted_erased_ck).
    await h.db.sql`
      UPDATE users SET status = 'deleted', phone = NULL, name = NULL, email = NULL, deleted_at = now()
       WHERE id = ${m.userId}`;
    const reason = 'Erased by hand after the storage outage, ticket 7';
    expect(
      await dataResolve(h.db, {
        by: 'audit-super@tatva.test',
        id: row!.id,
        resolution: 'completed_manually',
        reason,
      }),
    ).toMatchObject({ ok: true });
    const audits = await h.db.sql<{ actor_type: string; reason: string }[]>`
      SELECT actor_type, reason FROM audit_log
       WHERE action = 'data_request.complete_manual' AND entity_id = ${row!.id}`;
    expect(audits).toEqual([{ actor_type: 'staff', reason }]);
  });
});

describe('the audit log itself (ADMIN-007, ADMIN-021)', () => {
  it('refuses a staff row without a reason', async () => {
    await expect(h.db.sql`
      INSERT INTO audit_log (actor_type, actor_id, action, entity_type)
      VALUES ('staff', gen_random_uuid(), 'user.suspend', 'user')`).rejects.toThrow(
      /audit_reason_ck/,
    );
  });

  it.each(['tatva_app', 'tatva_admin', 'tatva_worker'])(
    // The role has no UPDATE or DELETE grant left, and the 0001 trigger refuses even the owner.
    'refuses UPDATE and DELETE from %s',
    async (role) => {
      for (const stmt of ['UPDATE audit_log SET reason = reason', 'DELETE FROM audit_log']) {
        await expect(
          h.db.sql.begin(async (tx) => {
            await tx.unsafe(`SET LOCAL ROLE ${role}`);
            await tx.unsafe(stmt);
          }),
        ).rejects.toThrow(/append-only|permission denied for table audit_log/);
      }
    },
  );
});

/**
 * Track C staff writes (TC14.4 item 10, D-TC-108): every write route under `admin/studio` and
 * `admin/studio/library` names the audit action it writes; the action is written by the API with the
 * staff reason (`ActionReason` on every handler; `audit_reason_ck` refuses a staff row without one) and
 * read back by a behaviour test. A new staff write route fails here until it is listed.
 */
const TRACK_C_STAFF_WRITES: Record<string, string> = {
  'POST /api/v1/admin/studio/designs': 'studio.design.create',
  'PATCH /api/v1/admin/studio/designs/:id': 'studio.design.update',
  'POST /api/v1/admin/studio/designs/:id/publish': 'studio.design.publish',
  'POST /api/v1/admin/studio/designs/:id/hide': 'studio.design.hide',
  'POST /api/v1/admin/studio/categories': 'studio.category.create',
  'PATCH /api/v1/admin/studio/categories/:id': 'studio.category.update',
  'POST /api/v1/admin/studio/categories/:id/publish': 'studio.category.publish',
  'POST /api/v1/admin/studio/categories/:id/retire': 'studio.category.retire',
  'POST /api/v1/admin/studio/library/sources': 'library.source_create',
  'PATCH /api/v1/admin/studio/library/sources/:id': 'library.source_update',
  'POST /api/v1/admin/studio/library/licences': 'library.licence_create',
  'PATCH /api/v1/admin/studio/library/licences/:id': 'library.licence_update',
  'POST /api/v1/admin/studio/library/assets': 'library.asset_create',
  'POST /api/v1/admin/studio/library/assets/bulk': 'library.bulk',
  'PATCH /api/v1/admin/studio/library/assets/:id': 'library.asset_update',
  'POST /api/v1/admin/studio/library/assets/:id/relink': 'library.asset_relink',
  'POST /api/v1/admin/studio/library/assets/:id/upload': 'library.upload',
  'POST /api/v1/admin/studio/library/assets/:id/upload/complete': 'library.transition',
  'POST /api/v1/admin/studio/library/assets/:id/transition': 'library.transition',
  'POST /api/v1/admin/studio/library/assets/:id/clear-duplicate': 'library.duplicate_clear',
  'POST /api/v1/admin/studio/library/import': 'library.import_start',
  // BF-092 (DS-032, DS-033): the staff catalogue and finish routes.
  'POST /api/v1/admin/studio/catalogue/import': 'catalogue.import',
  'POST /api/v1/admin/studio/catalogue/products/:id/retire': 'catalogue.product_retire',
  'POST /api/v1/admin/studio/catalogue/products/:id/restore': 'catalogue.product_restore',
  'POST /api/v1/admin/studio/catalogue/finishes': 'catalogue.finish_create',
  'PATCH /api/v1/admin/studio/catalogue/finishes/:id': 'catalogue.finish_update',
  'POST /api/v1/admin/studio/catalogue/finishes/:id/maps/:map': 'catalogue.finish_map_attach',
  'DELETE /api/v1/admin/studio/catalogue/finishes/:id/maps/:map': 'catalogue.finish_map_detach',
  // EC-004 (D-EC-05, D-EC-06): brands, suppliers, sources, permissions and product review; each
  // action is read back in catalogue-supply.e2e.test.ts.
  'POST /api/v1/admin/studio/catalogue/makers': 'catalogue.maker_create',
  // Scenario 2 W3.01: staff colour codes, each with its source.
  'POST /api/v1/admin/studio/catalogue/colours': 'catalogue.colour_create',
  'PATCH /api/v1/admin/studio/catalogue/makers/:id': 'catalogue.maker_update',
  'POST /api/v1/admin/studio/catalogue/suppliers': 'catalogue.supplier_create',
  'PATCH /api/v1/admin/studio/catalogue/suppliers/:id': 'catalogue.supplier_update',
  'POST /api/v1/admin/studio/catalogue/sources': 'catalogue.source_create',
  'PATCH /api/v1/admin/studio/catalogue/sources/:id': 'catalogue.source_update',
  'POST /api/v1/admin/studio/catalogue/sources/:id/permissions': 'catalogue.permission_record',
  'POST /api/v1/admin/studio/catalogue/permissions/:id/revoke': 'catalogue.permission_revoke',
  'POST /api/v1/admin/studio/catalogue/products': 'catalogue.product_create',
  'PATCH /api/v1/admin/studio/catalogue/products/:id': 'catalogue.product_correct',
  'POST /api/v1/admin/studio/catalogue/products/:id/approve': 'catalogue.product_approve',
  'POST /api/v1/admin/studio/catalogue/products/:id/reject': 'catalogue.product_reject',
  'POST /api/v1/admin/studio/catalogue/products/:id/merge': 'catalogue.product_merge',
  'POST /api/v1/admin/studio/catalogue/products/:id/images': 'catalogue.image_attach',
  'DELETE /api/v1/admin/studio/catalogue/products/:id/images/:imageId': 'catalogue.image_detach',
  'POST /api/v1/admin/studio/catalogue/variants/:id/prices': 'catalogue.price_add',
  'PUT /api/v1/admin/studio/catalogue/variants/:id/availability/:city':
    'catalogue.availability_set',
  // EC-005 (D-EC-05): ingestion and rights; each action is read back in catalogue-ingest.e2e.test.ts.
  'POST /api/v1/admin/studio/catalogue/ingest/preview': 'catalogue.ingest_preview',
  'POST /api/v1/admin/studio/catalogue/ingest/sheet': 'catalogue.ingest_start',
  'POST /api/v1/admin/studio/catalogue/ingest/feed': 'catalogue.ingest_start',
  'POST /api/v1/admin/studio/catalogue/ingest/:id/retry': 'catalogue.ingest_retry',
  'POST /api/v1/admin/studio/catalogue/ingest/:id/cancel': 'catalogue.ingest_cancel',
  'POST /api/v1/admin/studio/catalogue/permissions/:id/remove-images':
    'catalogue.permission_images_remove',
  // EC-017 (D-EC-1702, D-EC-1705): supplier members and profile changes; each action is read back
  // in supplier-portal.e2e.test.ts.
  'POST /api/v1/admin/studio/catalogue/suppliers/:id/members': 'supplier.member_add',
  'POST /api/v1/admin/studio/catalogue/supplier-members/:id/remove': 'supplier.member_remove',
  'POST /api/v1/admin/studio/catalogue/suppliers/:id/profile/publish': 'supplier.profile_publish',
  'POST /api/v1/admin/studio/catalogue/suppliers/:id/profile/send-back':
    'supplier.profile_send_back',
  // BF-131 (DS-058): rate cards; each action is read back in plan-estimates.e2e.test.ts.
  'POST /api/v1/admin/studio/rate-cards': 'rate_card.create',
  'POST /api/v1/admin/studio/rate-cards/:id/publish': 'rate_card.publish',
  'POST /api/v1/admin/studio/rate-cards/:id/withdraw': 'rate_card.withdraw',
};
const STAFF_WRITE = /^(POST|PUT|PATCH|DELETE) \/api\/v1\/admin\/studio\//;
/** The one action only this file's behaviour case below reads back. */
const COVERED_HERE = ['library.licence_create'];

describe('Track C staff writes are audited with a reason (TC14.4)', () => {
  it('lists every admin/studio write route, and nothing else', () => {
    const routes = h.app
      .get(RouteCatalogue)
      .routes()
      .map((r) => `${r.method} ${r.path}`)
      .filter((r) => STAFF_WRITE.test(r))
      .sort();
    expect(routes).toEqual(Object.keys(TRACK_C_STAFF_WRITES).sort());
  });

  it('writes each action in the API and reads it back in a behaviour test', () => {
    const actions = [...new Set(Object.values(TRACK_C_STAFF_WRITES))];
    const src = sources(join(API, 'src')).join('\n');
    expect(actions.filter((a) => !src.includes(`'${a}'`))).toEqual([]);
    const elsewhere = readdirSync(join(API, 'test'))
      .filter((f) => f.endsWith('.e2e.test.ts') && f !== 'admin-audit-coverage.e2e.test.ts')
      .map((f) => readFileSync(join(API, 'test', f), 'utf8'))
      .join('\n');
    expect(actions.filter((a) => !elsewhere.includes(a))).toEqual(COVERED_HERE);
  });

  it('takes the staff reason on every write handler of the two controllers', () => {
    for (const file of [
      'src/modules/admin-content/studio-admin.controller.ts',
      'src/modules/library/library-admin.controller.ts',
    ]) {
      const text = readFileSync(join(API, file), 'utf8');
      const handlers = text.split(/(?=@(?:Get|Post|Put|Patch|Delete)\()/).slice(1);
      const writes = handlers.filter((chunk) => /^@(Post|Put|Patch|Delete)\(/.test(chunk));
      expect(writes.length, file).toBeGreaterThan(0);
      const missing = writes
        .filter((chunk) => !chunk.includes('@ActionReason('))
        .map((chunk) => chunk.slice(0, 40));
      expect(missing, file).toEqual([]);
    }
  });

  it('library.licence_create: the row carries the staff id and the reason', async () => {
    const cookie = await staffSession(h, 'audit-ops-tc14@tatva.test', 'ops');
    const reason = 'TC14.4 audit coverage: a licence for the fixture source';
    const write = (path: string, body: object) =>
      request(h.app.getHttpServer())
        .post(`/api/v1/admin/studio/library${path}`)
        .set('Cookie', cookie)
        .set('Origin', ADMIN_ORIGIN)
        .set('X-Action-Reason', encodeURIComponent(reason))
        .send(body);
    const source = await write('/sources', { channel: 'tatva_editorial', name: 'Audit editorial' });
    expect(source.status, JSON.stringify(source.body)).toBe(201);
    const licence = await write('/licences', {
      source_id: (source.body as { id: string }).id,
      licence_type: 'tatva-assignment',
      rights_holder: 'Tatva Environment',
      allowed_commercial: true,
      allowed_edit: true,
      attribution_required: true,
      attribution_text: 'Photo for Tatva (test image)',
      review_due_at: new Date(Date.now() + 180 * 86_400_000).toISOString(),
    });
    expect(licence.status, JSON.stringify(licence.body)).toBe(201);
    const [staff] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM staff WHERE email = 'audit-ops-tc14@tatva.test'`;
    const rows = await h.db.sql<{ actor_type: string; actor_id: string; reason: string }[]>`
      SELECT actor_type, actor_id, reason FROM audit_log
       WHERE action = 'library.licence_create' AND entity_id = ${(licence.body as { id: string }).id}`;
    expect(rows).toEqual([{ actor_type: 'staff', actor_id: staff!.id, reason }]);
    // Without a reason the write is refused and nothing is written.
    const bare = await request(h.app.getHttpServer())
      .post('/api/v1/admin/studio/library/sources')
      .set('Cookie', cookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ channel: 'tatva_editorial', name: 'No reason' });
    expect(bare.status).toBe(400);
    expect(await h.db.sql`SELECT 1 FROM content_sources WHERE name = 'No reason'`).toHaveLength(0);
  });
});

// G-06: the Collections workspace writes, each with its dotted action (one route may write more
// than one action, for example a node patch is update, publish, unpublish or retire).
const G06_STAFF_WRITES: Record<string, string[]> = {
  'POST /api/v1/admin/taxonomy/nodes': ['taxonomy.node.create'],
  'PATCH /api/v1/admin/taxonomy/nodes/:id': [
    'taxonomy.node.update',
    'taxonomy.node.publish',
    'taxonomy.node.unpublish',
    'taxonomy.node.retire',
  ],
  'PUT /api/v1/admin/taxonomy/nodes/:id/spec-fields': ['taxonomy.spec_fields.update'],
  'POST /api/v1/admin/collections': ['collections.create'],
  'PATCH /api/v1/admin/collections/:id': ['collections.update', 'collections.schedule'],
  'POST /api/v1/admin/collections/:id/publish': ['collections.publish'],
  'POST /api/v1/admin/collections/:id/unpublish': ['collections.unpublish'],
  'POST /api/v1/admin/collections/:id/items': ['collections.item.add'],
  'POST /api/v1/admin/collections/:id/items/reorder': ['collections.item.reorder'],
  'PATCH /api/v1/admin/collections/:id/items/:itemId': [
    'collections.item.update',
    'collections.item.confirm',
  ],
  'DELETE /api/v1/admin/collections/:id/items/:itemId': ['collections.item.remove'],
};
const G06_WRITE = /^(POST|PUT|PATCH|DELETE) \/api\/v1\/admin\/(collections|taxonomy\/nodes)/;

describe('G-06 Collections staff writes are audited with a reason', () => {
  it('lists every Collections write route, and nothing else', () => {
    const routes = h.app
      .get(RouteCatalogue)
      .routes()
      .map((r) => `${r.method} ${r.path}`)
      .filter((r) => G06_WRITE.test(r))
      .sort();
    expect(routes).toEqual(Object.keys(G06_STAFF_WRITES).sort());
  });

  it('writes each action in the API, and the behaviour tests read the main ones back', () => {
    const actions = [...new Set(Object.values(G06_STAFF_WRITES).flat())];
    const src = sources(join(API, 'src')).join('\n');
    expect(actions.filter((a) => !src.includes(`'${a}'`))).toEqual([]);
    const tests = readFileSync(join(API, 'test', 'admin-collections.e2e.test.ts'), 'utf8');
    for (const a of [
      'taxonomy.node.create',
      'taxonomy.node.retire',
      'collections.publish',
      'collections.item.confirm',
      'collections.item.remove',
    ])
      expect(tests.includes(a), a).toBe(true);
  });

  it('takes the staff reason on every write handler', () => {
    const text = readFileSync(
      join(API, 'src/modules/collections/collections-admin.controller.ts'),
      'utf8',
    );
    const handlers = text.split(/(?=@(?:Get|Post|Put|Patch|Delete)\()/).slice(1);
    const writes = handlers.filter((chunk) => /^@(Post|Put|Patch|Delete)\(/.test(chunk));
    expect(writes.length).toBe(Object.keys(G06_STAFF_WRITES).length);
    for (const w of writes) expect(w).toContain("@ActionReason('R')");
  });
});
