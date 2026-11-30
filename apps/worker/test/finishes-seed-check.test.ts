import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runFinishesSeedCheck } from '../src/jobs/finishes-seed-check';

/** Scenario 2 W0.06: the one-off finishes seed check reads the catalogue against CODE_FINISHES. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => temp?.drop());

describe('finishes-seed-check', () => {
  it('reports the seeded catalogue equal to the code list', async () => {
    const r = await runFinishesSeedCheck(temp.sql);
    expect(r).toMatchObject({
      equal: true,
      missing_in_catalogue: [],
      missing_in_code: [],
      different: [],
    });
    expect(r.checked).toBeGreaterThan(10);
  });

  it('lists a changed swatch and a staff-only slug', async () => {
    await temp.sql`UPDATE catalogue_finishes SET swatch_hex = '#000000' WHERE slug = 'paint-olive'`;
    await temp.sql`INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, surfaces)
                   VALUES ('test-fixture-oxide', 'TEST FIXTURE oxide', 'paint', 'dark', '#2F2A26',
                           '{wall}')`;
    const r = await runFinishesSeedCheck(temp.sql);
    expect(r).toMatchObject({
      equal: false,
      different: ['paint-olive'],
      missing_in_code: ['test-fixture-oxide'],
      missing_in_catalogue: [],
    });
  });
});
