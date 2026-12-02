import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTempDatabase } from './testing/temp-database';

/**
 * Scenario 2 W3.01 (0110): a specification line points at exactly one product, a referenced
 * product cannot be hard deleted (RESTRICT), and a colour code is never stored without a source.
 */
let temp: Awaited<ReturnType<typeof createTempDatabase>>;
let maker: string;
let finish: string;
let plan: string;
let user: string;
beforeAll(async () => {
  temp = await createTempDatabase();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800003101', 'Asha Rao', 'active', 'homeowner') RETURNING id`;
  user = u!.id;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO home_plans (owner_user_id, title, current_version) VALUES (${user}, 'Spec home', 0)
    RETURNING id`;
  plan = p!.id;
  const [m] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name) VALUES ('w301-paints', 'Fixture Paints') RETURNING id`;
  maker = m!.id;
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, surfaces)
    VALUES ('w301-matt-white', 'Matt white', 'paint', 'light', '#F4F1EA', '{wall,ceiling}') RETURNING id`;
  finish = f!.id;
}, 120_000);
afterAll(async () => {
  await temp?.drop();
});

const colour = (code: string, sourceRef: string | null, system = 'ncs') =>
  temp.sql<{ id: string }[]>`
    INSERT INTO spec_colours (maker_id, system, code, name, source_kind, source_ref)
    VALUES (${maker}, ${system}, ${code}, 'Fixture shade', 'maker_published', ${sourceRef})
    RETURNING id`;

describe('0110 specification schema', () => {
  it('refuses a colour code without a source reference', async () => {
    await expect(colour('S 0502-Y', null)).rejects.toThrow(/null value|spec_colours/);
    await expect(colour('S 0502-Y', '  ')).rejects.toThrow(/spec_colours_source_ck/);
    const [c] = await colour('S 0502-Y', 'Fixture shade card 2026, page 4');
    expect(c!.id).toBeTruthy();
  });

  it('a line points at exactly one product', async () => {
    const [c] = await colour('S 1002-Y', 'Fixture shade card 2026, page 5');
    const line = (finishId: string | null, colourId: string | null) =>
      temp.sql`INSERT INTO spec_items (plan_id, subject_kind, subject_id, finish_id, colour_id, created_by)
               VALUES (${plan}, 'wall_face', 'w1:a', ${finishId}, ${colourId}, ${user})`;
    await expect(line(null, null)).rejects.toThrow(/spec_items_one_product_ck/);
    await expect(line(finish, c!.id)).rejects.toThrow(/spec_items_one_product_ck/);
    await line(finish, null);
  });

  it('keeps a referenced finish and colour (RESTRICT)', async () => {
    await expect(temp.sql`DELETE FROM catalogue_finishes WHERE id = ${finish}`).rejects.toThrow(
      /foreign key/,
    );
    const [c] = await colour('S 2002-Y', 'Fixture shade card 2026, page 6');
    await temp.sql`INSERT INTO spec_items (plan_id, subject_kind, subject_id, colour_id, created_by)
                   VALUES (${plan}, 'ceiling', 'room1', ${c!.id}, ${user})`;
    await expect(temp.sql`DELETE FROM spec_colours WHERE id = ${c!.id}`).rejects.toThrow(
      /foreign key/,
    );
  });

  it('a locked line carries its locked version, and lines go with their plan', async () => {
    await expect(
      temp.sql`INSERT INTO spec_items (plan_id, subject_kind, subject_id, finish_id, state, created_by)
               VALUES (${plan}, 'wall_face', 'w2:a', ${finish}, 'locked', ${user})`,
    ).rejects.toThrow(/spec_items_versions_ck/);
    await temp.sql`DELETE FROM home_plans WHERE id = ${plan}`;
    expect(await temp.sql`SELECT 1 FROM spec_items WHERE plan_id = ${plan}`).toHaveLength(0);
  });
});
