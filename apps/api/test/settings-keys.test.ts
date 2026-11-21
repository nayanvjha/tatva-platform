import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SETTING } from '../src/modules/settings/keys';
import { requirementsStandard } from '../src/modules/verification/requirements';

/**
 * Every settings key the API reads parses against its schema as seeded (seeds 001 to 006), so a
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

/**
 * Keys deliberately left unseeded until a founder decision; the reader treats absence as "no cap"
 * (D-MB8-03, OD-08). None today: `ai.limits` has a row for every capability (seeds 028, 030, 034)
 * and EC-020 seeded `ai.envelope_paise_month` with the budget's hard cap (seed 052, D-EC-2004).
 */
const UNSEEDED = new Set<string>([]);

describe('settings keys', () => {
  it.each(Object.entries(SETTING))('%s parses as seeded', async (_name, { key, schema }) => {
    const [row] = await temp.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = ${key}`;
    if (UNSEEDED.has(key)) {
      expect(row, `${key} stays unseeded until OD-08`).toBeUndefined();
      return;
    }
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

  it('reads the FD-1 verification standard and the 24-hour clock (D-P7-05, D-P7-38)', async () => {
    const value = async (key: string) => {
      const [row] = await temp.sql<
        { value: unknown }[]
      >`SELECT value FROM settings WHERE key = ${key}`;
      return row!.value;
    };
    const { verificationRequirements: req, verificationSlaHours: sla } = SETTING;
    const standard = requirementsStandard(req.schema.parse(await value(req.key)));
    expect(standard.version).toBe('fd1-default-1');
    expect(standard.slots.map((s) => [s.slot, s.required])).toEqual([
      ['photo_id', 'always'],
      ['business_proof', 'when_business_name'],
    ]);
    expect(standard.referencesRequired).toBe(2);
    expect(sla.schema.parse(await value(sla.key))).toBe(24);
  });
});
