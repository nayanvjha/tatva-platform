import { CatalogueProductList, PlanDetail, type PlanScene } from '@tatva/contracts';
import { applyPlanCommands, catalogueEntry, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { permitAndApproveImported } from './catalogue-fixtures';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * DS-035 task 6 run by BF-092 (D-BF-0921): the server re-checks every maker's size on save. A
 * verified catalogue piece with the catalogue's exact size keeps `catalogue_listed`; a forged
 * variant, an edited size or a retired product is stored as `user` ("Your own item"), and the
 * furniture checks run on catalogue pieces as on generic ones.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let ops: string;
const BASE = '/api/v1/plans';
const server = () => k.server();

function room(): PlanScene {
  return applyPlanCommands(createBlankPlan('Catalogue flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_600,
      name: 'Bedroom',
      room_type: 'bedroom',
    },
  ]);
}

let product: CatalogueProductList['data'][number];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 15 });
  k = conversationKit(h, '9897');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key IN ('features.plan_studio', 'features.plan_catalogue')`;
  ho = await k.homeowner('Asha Rao', 'homeowner');
  ops = await staffSession(h, 'plancat-ops@tatva.test', 'ops');
  await request(server())
    .post('/api/v1/admin/studio/catalogue/import')
    .set('Cookie', ops)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', 'BF-092 plans e2e')
    .send({
      kind: 'products',
      dry_run: false,
      csv: [
        'maker_slug,maker_name,product_slug,product_name,category,styles,variant_code,variant_label,width_mm,depth_mm,height_mm,front_access,size_provenance,size_evidence_ref,finish_slugs,default_finish_slug',
        'acme-beds,Acme Beds,panel-bed,Panel bed,bed,,q,Queen,1620,2100,900,none,manufacturer_confirmed,spec 4,,',
      ].join('\n'),
    })
    .expect(200);
  await permitAndApproveImported(h);
  const list = CatalogueProductList.parse(
    (await request(server()).get('/api/v1/catalogue/products?verified=true').expect(200)).body,
  );
  product = list.data[0]!;
});

afterAll(async () => {
  await h?.close();
});

const save = async (scene: PlanScene) =>
  PlanDetail.parse(
    (await request(server()).post(BASE).set(bearer(ho.token)).send({ scene }).expect(201)).body,
  );

describe('the server re-checks maker sizes (DS-035 task 6)', () => {
  it('keeps a verified size the catalogue confirms', async () => {
    const entry = catalogueEntry(product, product.variants[0]!);
    const p = room();
    const scene = applyPlanCommands(p, [
      { type: 'add_furniture', catalogue: entry, room_id: p.rooms[0]!.id, id: 'f1' },
    ]);
    const saved = await save(scene);
    expect(saved.scene.furniture[0]!.size.source).toBe('catalogue_listed');
    expect(saved.scene.furniture[0]!.item.variant_ref).toBe(entry.catalogue_id);
  });

  it('stores a forged variant or an edited size as user', async () => {
    const entry = catalogueEntry(product, product.variants[0]!);
    const p = room();
    const scene = applyPlanCommands(p, [
      { type: 'add_furniture', catalogue: entry, room_id: p.rooms[0]!.id, id: 'f1' },
    ]);
    const forged: PlanScene = {
      ...scene,
      furniture: [
        {
          ...scene.furniture[0]!,
          item: {
            ...scene.furniture[0]!.item,
            variant_ref: '00000000-0000-4000-8000-000000000001',
          },
        },
      ],
    };
    expect((await save(forged)).scene.furniture[0]!.size).toMatchObject({
      source: 'user',
      note: 'Not confirmed by the catalogue',
    });
    const edited: PlanScene = {
      ...scene,
      furniture: [
        { ...scene.furniture[0]!, size: { ...scene.furniture[0]!.size, width_mm: 1_400 } },
      ],
    };
    expect((await save(edited)).scene.furniture[0]!.size.source).toBe('user');
  });

  it('a retired product no longer confirms its size', async () => {
    const entry = catalogueEntry(product, product.variants[0]!);
    await h.db.sql`UPDATE catalogue_products SET status = 'retired' WHERE id = ${product.id}`;
    try {
      const p = room();
      const scene = applyPlanCommands(p, [
        { type: 'add_furniture', catalogue: entry, room_id: p.rooms[0]!.id, id: 'f1' },
      ]);
      expect((await save(scene)).scene.furniture[0]!.size.source).toBe('user');
    } finally {
      await h.db.sql`UPDATE catalogue_products SET status = 'active' WHERE id = ${product.id}`;
    }
  });

  it('runs the furniture checks on catalogue pieces (an overlap is found)', async () => {
    const entry = catalogueEntry(product, product.variants[0]!);
    const p = room();
    const scene = applyPlanCommands(p, [
      { type: 'add_furniture', catalogue: entry, room_id: p.rooms[0]!.id, id: 'f1' },
    ]);
    const twin = { ...scene.furniture[0]!, id: 'f2' };
    const saved = await save({ ...scene, furniture: [...scene.furniture, twin] });
    expect(saved.findings.some((f) => f.rule_id.startsWith('PL-FURN'))).toBe(true);
  });
});
