import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DesignRulesResponse, type DesignScene, type Opening } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  DEFAULT_RULES_SET_VERSION,
  RULEBOOK_CONSTRAINT_SEED,
  RULEBOOK_INSTRUCTION_SEED,
  clearanceLines,
  createBlankScene,
  isDefaultRuleSet,
  measurement,
  objectFromLibrary,
  ruleSetFromValues,
  ruleSetVersion,
  ruleValuesOf,
  rulesForScene,
  validateScene,
} from './index';

/** AI3-03 rulebook: seed 093 equals rules.ts, the merge is defensive, and DB values change results. */

const SEED = readFileSync(
  join(__dirname, '..', '..', 'db', 'seeds', '093_ai_rulebook.sql'),
  'utf8',
);

/** The (id, value jsonb, source, status, kind) of every row in the seed's VALUES list. */
function seedRows() {
  const re =
    /^ {2}\('([^']+)', 1, '([a-z]+)', '([a-z]+)', '((?:[^']|'')*)', '((?:[^']|'')*)'::jsonb, '((?:[^']|'')*)'::jsonb, '((?:[^']|'')*)', '([a-z]+)', '([a-z]+)', '([a-z]+)', 'seed'\),?$/gm;
  const un = (s: string) => s.replace(/''/g, "'");
  return [...SEED.matchAll(re)].map((m) => ({
    id: m[1]!,
    domain: m[2]!,
    kind: m[3]!,
    title: un(m[4]!),
    value: JSON.parse(un(m[5]!)) as Record<string, unknown>,
    applies_to: JSON.parse(un(m[6]!)) as Record<string, unknown>,
    source: un(m[7]!),
    basis: m[8]!,
    confidence: m[9]!,
    status: m[10]!,
  }));
}

describe('seed 093 equals rules.ts', () => {
  const rows = seedRows();
  const constraints = rows.filter((r) => r.kind === 'constraint');

  it('has every DEFAULT_RULES rule once, active, with its value and source', () => {
    expect(rows).toHaveLength(RULEBOOK_CONSTRAINT_SEED.length + RULEBOOK_INSTRUCTION_SEED.length);
    expect(constraints.map((r) => r.id).sort()).toEqual(
      Object.values(DEFAULT_RULES)
        .map((r) => r.id)
        .sort(),
    );
    for (const r of constraints) {
      expect(r.status).toBe('active');
      expect(r.basis).toBe('assumption');
      expect(r.confidence).toBe('low');
    }
  });

  it('gives back exactly DEFAULT_RULES through the loader merge', () => {
    const values = constraints.map((r) => ({ id: r.id, ...r.value, source: r.source }));
    const set = ruleSetFromValues(values);
    expect(set).toEqual(DEFAULT_RULES);
    expect(ruleSetVersion(set)).toBe(DEFAULT_RULES_SET_VERSION);
    expect(isDefaultRuleSet(set)).toBe(true);
  });

  it('keeps instruction rows as drafts with no figures and no em dash', () => {
    const instructions = rows.filter((r) => r.kind === 'instruction');
    expect(new Set(instructions.map((r) => r.domain))).toEqual(
      new Set([
        'architecture',
        'interior',
        'exterior',
        'furniture',
        'wall',
        'ceiling',
        'lighting',
        'decor',
        'materials',
        'spatial',
        'engineering',
        'manufacturing',
      ]),
    );
    for (const r of instructions) {
      expect(r.status).toBe('draft');
      expect(String(r.value.text)).not.toMatch(/\d/);
    }
    expect(SEED).not.toMatch(/—/);
    expect(SEED).toContain('ON CONFLICT (id, version) DO NOTHING');
  });
});

describe('ruleSetFromValues (loader fallback)', () => {
  it('returns the compiled defaults for no rows, null or an empty table', () => {
    expect(ruleSetFromValues(null)).toBe(DEFAULT_RULES);
    expect(ruleSetFromValues([])).toBe(DEFAULT_RULES);
  });

  it('ignores unknown ids, bad numbers and a preferred value below the minimum', () => {
    const set = ruleSetFromValues([
      { id: 'NOPE-01', value_mm: 1 },
      { id: 'BED-02', value_mm: -5 },
      { id: 'WRD-01', value_mm: 12.5 },
      { id: 'BED-01', value_mm: 700, preferred_mm: 650 },
      { id: 'WRD-03', value_mm: 500, preferred_mm: 900 },
    ]);
    expect(set).toEqual(DEFAULT_RULES);
  });

  it('takes value, preferred and source only; title, severity and basis stay in code', () => {
    const set = ruleSetFromValues([
      { id: 'BED-01', value_mm: 450, preferred_mm: 700, source: 'staff edit' },
      { id: 'LIV-01', value_mm: 420 },
    ]);
    expect(set.bed_side).toEqual({
      ...DEFAULT_RULES.bed_side,
      value_mm: 450,
      preferred_mm: 700,
      source: 'staff edit',
    });
    expect(set.sofa_table_min).toEqual({ ...DEFAULT_RULES.sofa_table_min, value_mm: 420 });
    expect(set.bed_side.severity).toBe('warning');
    expect(ruleSetVersion(set)).not.toBe(DEFAULT_RULES_SET_VERSION);
  });

  it('round-trips the response shape the API sends', () => {
    const body = { version: DEFAULT_RULES_SET_VERSION, rules: ruleValuesOf(DEFAULT_RULES) };
    expect(DesignRulesResponse.parse(body)).toEqual(body);
    expect(ruleSetFromValues(body.rules)).toEqual(DEFAULT_RULES);
  });
});

const door: Opening = {
  id: 'door-1',
  kind: 'door',
  wall: 'south',
  offset_mm: 2_300,
  width: measurement(900, 'tape', { onSite: true }),
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'in_right',
};

function bedroomWithBed(): DesignScene {
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: measurement(3_600, 'tape', { onSite: true }),
    depth: measurement(4_200, 'tape', { onSite: true }),
    ceilingHeight: measurement(2_900, 'tape', { onSite: true }),
  });
  // Bed pushed 400 mm from the west wall: one side has 400 mm.
  const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 400 + 810, 1_050);
  return { ...scene, room: { ...scene.room, openings: [door] }, objects: [bed] };
}

describe('acceptance: a changed active value changes the clearance result without code changes', () => {
  it('flags the 400 mm bed side with the defaults and not once the active value is 400', () => {
    const scene = bedroomWithBed();
    const before = validateScene(scene).findings.filter((f) => f.rule_id === 'BED-01');
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ required_mm: 600, measured_mm: 400 });

    const active = ruleSetFromValues([{ id: 'BED-01', value_mm: 400, preferred_mm: 750 }]);
    const after = validateScene(scene, { rules: rulesForScene(scene, active) });
    expect(after.findings.filter((f) => f.rule_id === 'BED-01')).toHaveLength(0);

    const stricter = ruleSetFromValues([{ id: 'BED-01', value_mm: 800, preferred_mm: 900 }]);
    const strict = validateScene(scene, { rules: rulesForScene(scene, stricter) });
    expect(strict.findings.filter((f) => f.rule_id === 'BED-01')[0]).toMatchObject({
      required_mm: 800,
    });
  });

  it('passes the base through clearanceLines', () => {
    const scene = bedroomWithBed();
    const base = clearanceLines(scene);
    const relaxed = clearanceLines(
      scene,
      ruleSetFromValues([{ id: 'BED-01', value_mm: 300, preferred_mm: 750 }]),
    );
    expect(JSON.stringify(relaxed)).not.toBe(JSON.stringify(base));
  });
});
