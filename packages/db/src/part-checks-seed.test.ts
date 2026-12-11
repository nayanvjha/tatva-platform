import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PART_CHECK_METHODS } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';

/**
 * AHS-P02.8 (seed 128, migration 0137), without a database: the seeded methods are exactly
 * PART_CHECK_METHODS (id, version, layer), all draft, and the migration is expand only. The
 * migrator test checks the rows and the constraints against Postgres.
 */
const seed = readFileSync(join(__dirname, '..', 'seeds', '128_part_checks_methods.sql'), 'utf8');
const migration = readFileSync(
  join(__dirname, '..', 'migrations', '0137_validation_records_plan_parts.sql'),
  'utf8',
);

describe('seed 128 part check methods', () => {
  it('seeds every PART_CHECK_METHODS row with its version and layer, as draft', () => {
    const rows = [...seed.matchAll(/\('([a-z_.]+)', '(\d+)', '[^']+', (\d)/g)].map((m) => ({
      id: m[1]!,
      version: m[2]!,
      layer: Number(m[3]),
    }));
    expect(rows).toEqual(
      Object.entries(PART_CHECK_METHODS).map(([id, m]) => ({
        id,
        version: m.version,
        layer: m.layer,
      })),
    );
    expect(seed.match(/'draft'\)/g)).toHaveLength(rows.length);
    expect(seed).toContain('ON CONFLICT (id, version) DO NOTHING');
    // The repair cap is not seeded (absent means 2).
    expect(seed).not.toMatch(/INSERT INTO settings/);
  });

  it('migration 0137 only adds or widens: no drop of a table or a column, no type change', () => {
    const body = migration
      .split('\n')
      .filter((l) => !l.startsWith('--'))
      .join('\n');
    expect(body).not.toMatch(/DROP (TABLE|COLUMN)|ALTER COLUMN \w+ TYPE|SET NOT NULL/i);
    // The only dropped constraint is put back wider in the same file.
    expect(body.match(/DROP CONSTRAINT (\w+)/g)).toEqual([
      'DROP CONSTRAINT validation_records_kind_ck',
    ]);
    expect(body).toMatch(
      /ADD CONSTRAINT validation_records_kind_ck[\s\S]*'plan_part_spec', 'plan_part'/,
    );
  });
});
