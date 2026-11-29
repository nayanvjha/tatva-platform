import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { colourName, deltaE76, swatchLabel } from './colour-names';
import {
  ROOM_LOGIC_KEYS,
  WORKSPACE_ROOM_TYPE_LABELS,
  WorkspaceRoomType,
  toRoomType,
} from './room-types';
import {
  AUTO_STYLE,
  STYLE_SLUGS,
  STYLE_SPECS,
  StyleSpec,
  type StyleSpec as Spec,
} from './style-specs';

/** ARD 07: the style library rules (prompt 07 section I). */

const MEASUREMENT =
  /\d+(?:[.,]\d+)?\s*(?:sq|ft|feet|foot|m\b|mm|cm|metre|meter|inch|yard)|\d+\s*(?:x|×|by)\s*\d+/i;
const MONEY = /₹|\brs\.?\s*\d|\binr\b|\brupees?\b|\blakh|\bcrore|\$|\bprice|\bcost/i;

const texts = (s: Spec): string[] => [
  s.display_name,
  s.summary,
  ...s.materials,
  ...s.furniture_language,
  ...s.lighting_approach,
  ...s.textures,
  ...s.avoid,
  ...s.indian_context,
];

const jaccard = (a: Set<string>, b: Set<string>) => {
  const inter = [...a].filter((x) => b.has(x)).length;
  return inter / new Set([...a, ...b]).size;
};

/** Mean nearest-colour distance, both ways (CIE76 delta E in Lab). */
const paletteDistance = (a: readonly string[], b: readonly string[]) => {
  const near = (x: string, ys: readonly string[]) => Math.min(...ys.map((y) => deltaE76(x, y)));
  const ab = a.reduce((s, x) => s + near(x, b), 0) / a.length;
  const ba = b.reduce((s, x) => s + near(x, a), 0) / b.length;
  return (ab + ba) / 2;
};

describe('style specs', () => {
  it('fifteen specs in the fixed order, plus Auto which is not a row', () => {
    expect(STYLE_SPECS.map((s) => s.slug)).toEqual([...STYLE_SLUGS]);
    expect(STYLE_SPECS).toHaveLength(15);
    expect(AUTO_STYLE).toBe('auto');
    expect(STYLE_SLUGS).not.toContain('auto');
  });

  it('each spec passes StyleSpec and the swatch is a subset of the palette', () => {
    for (const s of STYLE_SPECS) {
      const r = StyleSpec.safeParse(s);
      expect(r.success, `${s.slug}: ${JSON.stringify(r.error?.issues)}`).toBe(true);
      expect(s.swatch.every((h) => s.palette.includes(h))).toBe(true);
    }
  });

  it('no spec text states a measurement, a money figure or a brand', () => {
    for (const s of STYLE_SPECS) {
      for (const t of texts(s)) {
        expect(MEASUREMENT.test(t), `${s.slug}: ${t}`).toBe(false);
        expect(MONEY.test(t), `${s.slug}: ${t}`).toBe(false);
        expect(/—/.test(t), `${s.slug}: em dash`).toBe(false);
      }
    }
  });

  it('all 105 pairs are distinct (materials and textures, palette, furniture language)', () => {
    let pairs = 0;
    for (let i = 0; i < STYLE_SPECS.length; i++) {
      for (let j = i + 1; j < STYLE_SPECS.length; j++) {
        const a = STYLE_SPECS[i]!;
        const b = STYLE_SPECS[j]!;
        pairs += 1;
        const mats = jaccard(
          new Set([...a.materials, ...a.textures]),
          new Set([...b.materials, ...b.textures]),
        );
        expect(mats, `${a.slug} / ${b.slug} materials`).toBeLessThanOrEqual(0.5);
        expect(
          paletteDistance(a.palette, b.palette),
          `${a.slug} / ${b.slug} palette`,
        ).toBeGreaterThanOrEqual(12);
        expect(new Set(a.furniture_language)).not.toEqual(new Set(b.furniture_language));
      }
    }
    expect(pairs).toBe(105);
  });

  it('swatches have accessible names', () => {
    expect(colourName('#ffffff')).toBe('white');
    for (const s of STYLE_SPECS)
      expect(swatchLabel(s.swatch).split(', ')).toHaveLength(s.swatch.length);
  });
});

describe('room types (03C values unchanged) and room logic', () => {
  it('values and order are the 03C list', () => {
    expect(WorkspaceRoomType.options).toEqual([
      'auto',
      'living',
      'bedroom_master',
      'bedroom_kids',
      'bedroom_guest',
      'kitchen_modular',
      'dining',
      'pooja',
      'study_home_office',
      'balcony',
      'utility',
      'bathroom',
      'foyer',
      'multi_purpose',
    ]);
  });

  it('toRoomType is total and every type has a label and room logic keys', () => {
    for (const v of WorkspaceRoomType.options) {
      expect(typeof toRoomType(v)).toBe('string');
      expect(WORKSPACE_ROOM_TYPE_LABELS[v].length).toBeGreaterThan(0);
      expect(Array.isArray(ROOM_LOGIC_KEYS[v])).toBe(true);
    }
    expect(ROOM_LOGIC_KEYS.pooja).toContain('room.pooja');
    expect(ROOM_LOGIC_KEYS.balcony).toEqual(
      expect.arrayContaining(['logic.ventilation', 'room.balcony']),
    );
    expect(ROOM_LOGIC_KEYS.multi_purpose).toEqual(
      expect.arrayContaining(['logic.compact', 'room.multi_purpose']),
    );
    expect(ROOM_LOGIC_KEYS.auto).toEqual([]);
  });

  it('every best room type is covered by at least one style', () => {
    for (const v of WorkspaceRoomType.options.filter((x) => x !== 'auto')) {
      expect(
        STYLE_SPECS.some((s) => (s.best_room_types as string[]).includes(v)),
        v,
      ).toBe(true);
    }
  });
});

describe('seed 064 equals STYLE_SPECS', () => {
  it('every styles row stores exactly the spec and its best room types', () => {
    const sql = readFileSync(
      join(__dirname, '..', '..', 'db', 'seeds', '064_ard_design_intelligence.sql'),
      'utf8',
    );
    const rows = [
      ...sql.matchAll(
        /^ {2}\('([a-z-]+)', .*?'(\{"slug".*?\})'::jsonb, ARRAY\[(.*?)\]::text\[\]\)/gm,
      ),
    ];
    expect(rows).toHaveLength(15);
    const stored = rows.map((m) => JSON.parse(m[2]!.replace(/''/g, "'")) as unknown);
    expect(stored).toEqual(STYLE_SPECS);
    for (const m of rows) {
      const spec = STYLE_SPECS.find((s) => s.slug === m[1])!;
      expect(m[3]!.split(', ').map((x) => x.replace(/'/g, ''))).toEqual(spec.best_room_types);
    }
  });
});
