import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SPATIAL_EXPLANATION_JSON_SCHEMA } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';

/**
 * SI-008 (seed 061), without a database: the `spatial_explain` prompt row's schema text is exactly
 * z.toJSONSchema(SpatialExplanationOutput), the switch is seeded off, and the route stays local
 * (in India). The migrator test checks the same against Postgres.
 */
const seed = readFileSync(join(__dirname, '..', 'seeds', '061_spatial_explain_ai.sql'), 'utf8');

describe('seed 061 spatial_explain', () => {
  it('stores the contract schema in the p1 prompt row', () => {
    const rows = [...seed.matchAll(/'(\{"\$schema"[^']*)'/g)].map((m) => m[1]!);
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]!)).toEqual(SPATIAL_EXPLANATION_JSON_SCHEMA);
  });

  it('leaves the capability off and the route local', () => {
    expect(seed).toContain(`'{"spatial_explain":false}'::jsonb || value`);
    expect(seed).toMatch(
      /"spatial_explain": \{"primary": "fake", "model_id": "fake-text-1", "region": "local"\}/,
    );
    expect(seed).toMatch(/'spatial_explain', 'p1', 'CTO'[\s\S]*, false\)/);
  });
});
