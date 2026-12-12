import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * P2.5 (seed 141), without a database: `features.enquiry_project_share` is seeded off in every
 * environment and a reseed never undoes a staff change. The migrator test counts the row.
 */
const seed = readFileSync(join(__dirname, '..', 'seeds', '141_enquiry_project_share.sql'), 'utf8');

describe('seed 141: the enquiry project-share switch', () => {
  it('stores features.enquiry_project_share off, once, without overwriting', () => {
    const rows = [...seed.matchAll(/\('([a-z0-9_.]+)', '([^']*)'/g)].map((m) => [m[1], m[2]]);
    expect(rows).toEqual([['features.enquiry_project_share', '{"enabled":false}']]);
    expect(JSON.parse(rows[0]![1]!)).toEqual({ enabled: false });
    expect(seed).toMatch(/ON CONFLICT \(key\) DO NOTHING;/);
    expect(seed).not.toMatch(/—/);
  });
});
