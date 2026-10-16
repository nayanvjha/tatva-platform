import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SETTING } from '../src/modules/settings/keys';

/**
 * Every settings key the API reads parses against its schema as seeded (seeds 001 to 004), so a
 * seed and its schema cannot drift apart (P6-PLAN T02).
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

beforeAll(async () => {
  temp = await createTempDatabase();
});

afterAll(async () => {
  await temp?.drop();
});

describe('settings keys', () => {
  it.each(Object.entries(SETTING))('%s parses as seeded', async (_name, { key, schema }) => {
    const [row] = await temp.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = ${key}`;
    expect(row, `seed for ${key}`).toBeDefined();
    const parsed = schema.safeParse(row!.value);
    expect(parsed.error?.issues ?? []).toEqual([]);
  });

  it('reads the portfolio limits and switches with pairing off', async () => {
    const read = async <K extends keyof typeof SETTING>(name: K) => {
      const { key, schema } = SETTING[name];
      const [row] = await temp.sql<
        { value: unknown }[]
      >`SELECT value FROM settings WHERE key = ${key}`;
      return schema.parse(row!.value);
    };
    expect(await read('portfolioLimits')).toMatchObject({ max_images_per_project: 20 });
    expect(await read('portfolioFeatures')).toEqual({ pairing: false });
    expect(await read('professionalLimits')).toMatchObject({ min_onboarding_images: 3 });
  });
});
