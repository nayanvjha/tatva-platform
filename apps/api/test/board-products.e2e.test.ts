import { randomUUID } from 'node:crypto';
import { AddBoardItemResult, BoardDetail, BoardProducts, SavedIn } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * EC-019 (TATVA-DOCS/36 Prompt 019, D-EC-1902): saving a catalogue product to a board from the
 * phone. Only a listed product (approved, a written permission in force, not retired) can be
 * saved; it is read through `GET /boards/{id}/products` and never inside `BoardDetail.items`
 * (installed builds parse it strictly, D-FO-06); `saved-in` answers by product id; a product that
 * stops being listed keeps its row as unavailable; another member's board is a 404; never a price.
 * Every name is a TEST FIXTURE; no real supplier, product or price.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let listed: string;
let retired: string;
let inReview: string;

const BOARDS = '/api/v1/boards';
const server = () => k.server();
const setting = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const add = (token: string, boardId: string, body: object, key: string = randomUUID()) =>
  request(server())
    .post(`${BOARDS}/${boardId}/items`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);

async function board(token: string, name: string) {
  const res = await request(server())
    .post(BOARDS)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .send({ name });
  if (res.status !== 201) throw new Error(`create ${res.status}: ${JSON.stringify(res.body)}`);
  return BoardDetail.parse(res.body);
}

async function product(o: {
  maker: string;
  source: string;
  supplier: string;
  slug: string;
  name: string;
  review?: string;
  status?: string;
}) {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_products (maker_id, slug, name, category, styles, materials, colours,
                                    review_state, status, source_id, supplier_id)
    VALUES (${o.maker}, ${o.slug}, ${o.name}, 'bed', ${['japandi']}, ${['solid_wood']},
            ${['walnut']}, ${o.review ?? 'approved'}, ${o.status ?? 'active'}, ${o.source},
            ${o.supplier})
    RETURNING id`;
  await h.db.sql`
    INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                    front_access, size_provenance, size_evidence_ref)
    VALUES (${p!.id}, 'v0', 'TEST FIXTURE queen', 1620, 2100, 900, 'none',
            'manufacturer_confirmed', 'TEST FIXTURE spec sheet')`;
  return p!.id;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  k = conversationKit(h, '9867');
  await setting('features.boards', { enabled: true });
  await setting('features.plan_catalogue', { enabled: true });
  ho = await k.homeowner('Kavya Rao', 'homeowner');
  other = await k.homeowner('Neel Das', 'homeowner');
  const [sup] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name, city, status, verified_at)
    VALUES ('test-board-supplier', 'TEST FIXTURE board supplier', 'gurugram', 'active', now())
    RETURNING id`;
  const [src] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE board sheet', ${sup!.id}) RETURNING id`;
  await h.db.sql`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
      allow_display, allow_download, allow_transform, allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', '2026-01-01', 'TEST FIXTURE letter', true, false,
            false, true)`;
  const [m] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name, status)
    VALUES ('test-board-maker', 'TEST Board Maker', 'active') RETURNING id`;
  const base = { maker: m!.id, source: src!.id, supplier: sup!.id };
  listed = await product({ ...base, slug: 'board-bed', name: 'TEST Walnut bed' });
  retired = await product({ ...base, slug: 'board-gone', name: 'TEST Retired bed' });
  inReview = await product({
    ...base,
    slug: 'board-review',
    name: 'TEST Bed in review',
    review: 'in_review',
  });
  // Retired after the fixture is made: a product a board already holds can be retired later.
  await h.db.sql`UPDATE catalogue_products SET status = 'retired' WHERE id = ${retired}`;
});

afterAll(async () => {
  await h?.close();
});

describe('EC-019 products on boards (D-EC-1902)', () => {
  it('saves a listed product, keeps it out of BoardDetail.items and lists it on /products', async () => {
    const b = await board(ho.token, 'Bedroom things');
    const res = await add(ho.token, b.id, { kind: 'product', product_id: listed }).expect(201);
    const added = AddBoardItemResult.parse(res.body);
    expect(added.item.kind).toBe('product');
    expect(added.item.snapshot.title).toBe('TEST Walnut bed');
    expect(added.item.snapshot.professional_name).toBe('TEST Board Maker');

    const detail = BoardDetail.parse((await get(ho.token, `${BOARDS}/${b.id}`).expect(200)).body);
    expect(detail.items).toEqual([]);
    // The count on the card includes the product (the board holds it).
    expect(detail.item_count).toBe(1);

    const products = BoardProducts.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/products`).expect(200)).body,
    );
    expect(products.product_items).toHaveLength(1);
    const [row] = products.product_items;
    expect(row!.state).toBe('ok');
    expect(row!.product?.id).toBe(listed);
    expect(row!.product?.name).toBe('TEST Walnut bed');
    // Never a price, rate or currency (D-EC-0601).
    expect(JSON.stringify(products)).not.toMatch(/price|paise|rupee|₹|currency/i);
  });

  it('a second save of the same product on the same board is a 409 with the item', async () => {
    const b = await board(ho.token, 'Twice');
    await add(ho.token, b.id, { kind: 'product', product_id: listed }).expect(201);
    const dup = await add(ho.token, b.id, { kind: 'product', product_id: listed }).expect(409);
    expect(errorOf(dup.body).code).toBe('BOARD_ITEM_EXISTS');
  });

  it('the same idempotency key replays the save without a second row', async () => {
    const b = await board(ho.token, 'Replay');
    const key = randomUUID();
    const first = await add(ho.token, b.id, { kind: 'product', product_id: listed }, key);
    const again = await add(ho.token, b.id, { kind: 'product', product_id: listed }, key);
    expect(first.status).toBe(201);
    expect(again.status).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const products = BoardProducts.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/products`).expect(200)).body,
    );
    expect(products.product_items).toHaveLength(1);
  });

  it('refuses a product that is retired, in review or unknown', async () => {
    const b = await board(ho.token, 'Refusals');
    for (const id of [retired, inReview, randomUUID()]) {
      const res = await add(ho.token, b.id, { kind: 'product', product_id: id }).expect(404);
      expect(errorOf(res.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
    }
  });

  it('refuses a product body without a product id (400)', async () => {
    const b = await board(ho.token, 'Bad body');
    await add(ho.token, b.id, { kind: 'product' }).expect(400);
  });

  it('saved-in answers by product id, own boards only', async () => {
    const a = await board(ho.token, 'Where one');
    const c = await board(ho.token, 'Where two');
    await add(ho.token, a.id, { kind: 'product', product_id: listed }).expect(201);
    const where = SavedIn.parse(
      (await get(ho.token, `${BOARDS}/saved-in?product_id=${listed}`).expect(200)).body,
    );
    expect(where.board_ids).toContain(a.id);
    expect(where.board_ids).not.toContain(c.id);
    const theirs = SavedIn.parse(
      (await get(other.token, `${BOARDS}/saved-in?product_id=${listed}`).expect(200)).body,
    );
    expect(theirs.board_ids).toEqual([]);
    // Exactly one source per question.
    await get(
      ho.token,
      `${BOARDS}/saved-in?product_id=${listed}&portfolio_image_id=${randomUUID()}`,
    ).expect(400);
  });

  it('a product that stops being listed stays on the board as unavailable, with its snapshot', async () => {
    const b = await board(ho.token, 'Later retired');
    const id = await (async () => {
      const [row] = await h.db.sql<{ maker_id: string; source_id: string; supplier_id: string }[]>`
        SELECT maker_id, source_id, supplier_id FROM catalogue_products WHERE id = ${listed}`;
      return product({
        maker: row!.maker_id,
        source: row!.source_id,
        supplier: row!.supplier_id,
        slug: 'board-later',
        name: 'TEST Bed retired later',
      });
    })();
    await add(ho.token, b.id, { kind: 'product', product_id: id }).expect(201);
    await h.db.sql`UPDATE catalogue_products SET status = 'retired' WHERE id = ${id}`;
    const products = BoardProducts.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/products`).expect(200)).body,
    );
    expect(products.product_items[0]!.state).toBe('unavailable');
    expect(products.product_items[0]!.product).toBeNull();
    expect(products.product_items[0]!.snapshot.title).toBe('TEST Bed retired later');
  });

  it("another member's board is a 404 for reads and saves", async () => {
    const b = await board(ho.token, 'Private');
    await get(other.token, `${BOARDS}/${b.id}/products`).expect(404);
    await add(other.token, b.id, { kind: 'product', product_id: listed }).expect(404);
  });

  it('removing the product item removes it from /products and writes the kind only', async () => {
    const b = await board(ho.token, 'Remove');
    const added = AddBoardItemResult.parse(
      (await add(ho.token, b.id, { kind: 'product', product_id: listed }).expect(201)).body,
    );
    await request(server())
      .delete(`${BOARDS}/${b.id}/items/${added.item.id}`)
      .set(bearer(ho.token))
      .expect(204);
    const products = BoardProducts.parse(
      (await get(ho.token, `${BOARDS}/${b.id}/products`).expect(200)).body,
    );
    expect(products.product_items).toEqual([]);
    const rows = await h.db.sql<{ props: { kind: string } }[]>`
      SELECT props FROM analytics_events WHERE name = 'board_item_added' AND user_id = ${ho.userId}
       ORDER BY created_at DESC LIMIT 1`;
    expect(rows[0]?.props.kind).toBe('product');
  });

  it('with the catalogue off, saving is refused and saved rows read as unavailable', async () => {
    const b = await board(ho.token, 'Catalogue off');
    await add(ho.token, b.id, { kind: 'product', product_id: listed }).expect(201);
    await setting('features.plan_catalogue', { enabled: false });
    try {
      const res = await add(ho.token, (await board(ho.token, 'Off two')).id, {
        kind: 'product',
        product_id: listed,
      }).expect(404);
      expect(errorOf(res.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
      const products = BoardProducts.parse(
        (await get(ho.token, `${BOARDS}/${b.id}/products`).expect(200)).body,
      );
      expect(products.product_items[0]!.state).toBe('unavailable');
    } finally {
      await setting('features.plan_catalogue', { enabled: true });
    }
  });
});
