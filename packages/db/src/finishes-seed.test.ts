import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from './migrator';
import { createTempDatabase } from './testing/temp-database';

/**
 * Seed 098 (Scenario 2 W0.06, AS-3): the migrated and seeded `catalogue_finishes` rows equal the
 * seed on slug, family, tone, swatch and surfaces (packages/design proves the seed equals
 * CODE_FINISHES), and the seed is idempotent and never overwrites a staff edit.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
const ROW =
  /^\s+\('([a-z0-9-]+)', '(?:[^']|'')*', '([a-z]+)', '([a-z]+)', '(#[0-9A-F]{6})', '[a-z_]+', '\{([a-z,]+)\}'\),?$/;
const seedRows = readFileSync(join(__dirname, '../seeds/098_catalogue_finishes.sql'), 'utf8')
  .split('\n')
  .map((l) => ROW.exec(l))
  .filter((m): m is RegExpExecArray => m !== null)
  .map((m) => ({
    slug: m[1],
    family: m[2],
    tone: m[3],
    swatch_hex: m[4],
    surfaces: m[5]!.split(',').sort(),
  }));

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('seed 098 catalogue finishes', () => {
  it('leaves the database rows equal to the seed', async () => {
    expect(seedRows.length).toBeGreaterThan(10);
    const rows = await temp.sql<
      { slug: string; family: string; tone: string; swatch_hex: string; surfaces: string[] }[]
    >`SELECT slug, family, tone, swatch_hex, surfaces FROM catalogue_finishes
       WHERE slug = ANY(${seedRows.map((r) => r.slug!)}) ORDER BY slug`;
    expect(rows.map((r) => ({ ...r, surfaces: [...r.surfaces].sort() }))).toEqual(
      [...seedRows].sort((a, b) => (a.slug! < b.slug! ? -1 : 1)),
    );
  });

  it('is idempotent and keeps a staff edit', async () => {
    await temp.sql`UPDATE catalogue_finishes SET label = 'TEST FIXTURE staff label'
                    WHERE slug = 'marble-white'`;
    await seed(temp.sql);
    const [r] = await temp.sql<{ label: string; n: number }[]>`
      SELECT label, (SELECT count(*)::int FROM catalogue_finishes) AS n
        FROM catalogue_finishes WHERE slug = 'marble-white'`;
    expect(r!.label).toBe('TEST FIXTURE staff label');
    expect(r!.n).toBeGreaterThanOrEqual(seedRows.length);
  });
});
