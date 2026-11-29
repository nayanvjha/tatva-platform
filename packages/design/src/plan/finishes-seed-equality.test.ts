import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CODE_FINISHES, finishesFromCatalogue, finishSeedDrift, finishById } from './finishes';

/**
 * Scenario 2 W0.06 (AS-3, AC-08): `catalogue_finishes` is the one finish source. Seed 098 is
 * generated from CODE_FINISHES and the two must match on every slug, family, tone, swatch and
 * surfaces; a swatch changed in code alone fails here. (packages/db proves the database rows equal
 * the seed.)
 */
const SEED = join(__dirname, '../../../db/seeds/098_catalogue_finishes.sql');
const ROW =
  /^\s+\('([a-z0-9-]+)', '((?:[^']|'')*)', '([a-z]+)', '([a-z]+)', '(#[0-9A-F]{6})', '(demo_template|manufacturer_confirmed)', '\{([a-z,]+)\}'\),?$/;

function seedRows() {
  return readFileSync(SEED, 'utf8')
    .split('\n')
    .map((l) => ROW.exec(l))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({
      slug: m[1]!,
      label: m[2]!.replace(/''/g, "'"),
      family: m[3]! as (typeof CODE_FINISHES)[number]['family'],
      tone: m[4]! as (typeof CODE_FINISHES)[number]['tone'],
      swatch_hex: m[5]!,
      verification: m[6]! as 'demo_template',
      surfaces: m[7]!.split(',') as ('floor' | 'wall' | 'ceiling' | 'furniture')[],
    }));
}

describe('finishes seed equals CODE_FINISHES (AC-08)', () => {
  it('matches every slug, family, tone, swatch and surfaces', () => {
    const rows = seedRows();
    expect(rows).toHaveLength(CODE_FINISHES.length);
    expect(finishSeedDrift(rows)).toEqual({
      missing_in_catalogue: [],
      missing_in_code: [],
      different: [],
    });
    for (const f of CODE_FINISHES) {
      const r = rows.find((x) => x.slug === f.id)!;
      expect({ family: r.family, tone: r.tone, hex: r.swatch_hex }).toEqual({
        family: f.family,
        tone: f.tone,
        hex: f.hex,
      });
    }
  });

  it('fails when a swatch changes in code only', () => {
    const changed = CODE_FINISHES.map((f) =>
      f.id === 'marble-white' ? { ...f, hex: '#FFFFFF' } : f,
    );
    expect(finishSeedDrift(seedRows(), changed).different).toEqual(['marble-white']);
    const dropped = CODE_FINISHES.filter((f) => f.id !== 'kota-stone');
    expect(finishSeedDrift(seedRows(), dropped).missing_in_code).toEqual(['kota-stone']);
  });

  it('reads plan finishes from catalogue rows with no visible change, falling back to code', () => {
    const list = finishesFromCatalogue(seedRows());
    for (const f of CODE_FINISHES) {
      expect(finishById(f.id, list)).toMatchObject({ id: f.id, label: f.label, hex: f.hex });
    }
    // A catalogue that lacks a code id still resolves it from the code list.
    const partial = finishesFromCatalogue(seedRows().filter((r) => r.slug !== 'kota-stone'));
    expect(finishById('kota-stone', partial)?.hex).toBe(finishById('kota-stone')!.hex);
    // A swatch staff changed in the catalogue is what the plan shows.
    const edited = finishesFromCatalogue(
      seedRows().map((r) => (r.slug === 'paint-olive' ? { ...r, swatch_hex: '#7F7D60' } : r)),
    );
    expect(finishById('paint-olive', edited)?.hex).toBe('#7F7D60');
  });
});
