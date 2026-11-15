import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../../rules';
import { bedroomPlan, piece } from '../__fixtures__/furniture-plans';
import { validatePlan } from '../validate';
import { clearanceZones, furnitureFindings, furnitureProblems } from './clearance';

// Inner floor of the fixture: x and y from 57.5 to 3,942.5 and 3,442.5 (115 mm walls).
const IN = 57.5;

const kinds = (p: ReturnType<typeof bedroomPlan>) => furnitureProblems(p).map((x) => x.rule_id);

describe('BF-090 furniture checks', () => {
  it('finds nothing for a queen bed in the middle against the north wall', () => {
    const p = { ...bedroomPlan(), furniture: [piece('bed_queen', 'f1', 2_000, IN + 1_025)] };
    expect(furnitureProblems(p)).toEqual([]);
  });

  it('PL-FURN-01: two pieces overlap', () => {
    const p = {
      ...bedroomPlan(),
      furniture: [
        piece('bed_queen', 'f1', 2_000, IN + 1_025),
        piece('side_table', 'f2', 2_000, 1_000),
      ],
    };
    const o = furnitureProblems(p).filter((x) => x.rule_id === 'PL-FURN-01');
    expect(o).toHaveLength(1);
    expect(o[0]!.element_ids).toEqual(['f1', 'f2']);
    expect(o[0]!.message).toMatch(/^Two pieces overlap/);
  });

  it('PL-FURN-02: a piece crosses a wall, or is outside every room', () => {
    const through = { ...bedroomPlan(), furniture: [piece('bed_queen', 'f1', 2_000, 900)] };
    expect(kinds(through)).toContain('PL-FURN-02');
    const outside = { ...bedroomPlan(), furniture: [piece('bench', 'f1', 9_000, 9_000)] };
    const f = furnitureProblems(outside).find((x) => x.rule_id === 'PL-FURN-02')!;
    expect(f.message).toMatch(/not inside a room/);
  });

  it('PL-FURN-03: a piece in a door swing', () => {
    const p = { ...bedroomPlan(), furniture: [piece('dresser', 'f1', 3_300, 3_100, 180)] };
    expect(kinds(p)).toContain('PL-FURN-03');
    const noDoor = {
      ...bedroomPlan(false),
      furniture: [piece('dresser', 'f1', 3_300, 3_100, 180)],
    };
    expect(kinds(noDoor)).not.toContain('PL-FURN-03');
  });

  it('PL-FURN-04: a double bed against a side wall is short of the bed side value', () => {
    const p = { ...bedroomPlan(), furniture: [piece('bed_king', 'f1', IN + 925, IN + 1_025)] };
    const c = furnitureProblems(p).filter((x) => x.rule_id === 'PL-FURN-04');
    expect(c).toHaveLength(1);
    expect(c[0]!.rule).toBe(DEFAULT_RULES.bed_side);
    expect(c[0]!.required_mm).toBe(DEFAULT_RULES.bed_side.value_mm);
    expect(c[0]!.measured_mm).toBe(0);
  });

  it('PL-FURN-04: hinged doors need the WRD-01 zone; a piece in front shortens it', () => {
    const p = {
      ...bedroomPlan(false),
      furniture: [
        piece('wardrobe_2door', 'f1', 1_000, IN + 300),
        piece('bench', 'f2', 1_000, IN + 800),
      ],
    };
    const c = furnitureProblems(p).find(
      (x) => x.rule_id === 'PL-FURN-04' && x.element_ids[0] === 'f1',
    )!;
    expect(c.rule).toBe(DEFAULT_RULES.wardrobe_hinged);
    expect(c.required_mm).toBe(DEFAULT_RULES.wardrobe_hinged.value_mm);
    expect(c.measured_mm).toBeLessThan(DEFAULT_RULES.wardrobe_hinged.value_mm);
  });

  it('reads every clearance value from DEFAULT_RULES', () => {
    const z = (key: string) => clearanceZones(piece(key, 'x', 0, 0));
    expect(z('bed_king').map((x) => x.need_mm)).toEqual([
      DEFAULT_RULES.bed_side.value_mm,
      DEFAULT_RULES.bed_side.value_mm,
      DEFAULT_RULES.bed_foot.value_mm,
    ]);
    expect(z('wardrobe_2door')[0]!.need_mm).toBe(DEFAULT_RULES.wardrobe_hinged.value_mm);
    expect(z('wardrobe_sliding')[0]!.need_mm).toBe(DEFAULT_RULES.wardrobe_sliding.value_mm);
    const dresser = piece('dresser', 'x', 0, 0);
    expect(z('dresser')[0]!.need_mm).toBe(
      dresser.size.depth_mm + DEFAULT_RULES.drawer_standing.value_mm,
    );
    expect(z('sofa_3seat')[0]!.need_mm).toBe(DEFAULT_RULES.path_width.value_mm);
    expect(z('dining_4').map((x) => x.side)).toEqual(['front', 'back']);
    expect(z('coffee_table')).toEqual([]);
  });

  it('LIV-01: a coffee table too close to a sofa', () => {
    const p = {
      ...bedroomPlan(false),
      furniture: [
        piece('sofa_3seat', 'f1', 2_000, IN + 425),
        piece('coffee_table', 'f2', 2_000, IN + 850 + 200 + 275),
      ],
    };
    const c = furnitureProblems(p).find((x) => x.rule === DEFAULT_RULES.sofa_table_min)!;
    expect(c.required_mm).toBe(DEFAULT_RULES.sofa_table_min.value_mm);
    expect(c.measured_mm).toBe(200);
  });

  it('turns problems into warnings in validatePlan, with the rule source on PL-FURN-04', () => {
    const p = {
      ...bedroomPlan(),
      furniture: [
        piece('bed_king', 'f1', IN + 925, IN + 1_025),
        piece('bench', 'f2', 9_000, 9_000),
      ],
    };
    const fs = validatePlan(p).filter((f) => f.rule_id.startsWith('PL-FURN'));
    expect(fs.map((f) => f.rule_id).sort()).toEqual(['PL-FURN-02', 'PL-FURN-04']);
    for (const f of fs) expect(f.severity).toBe('warning');
    const c = fs.find((f) => f.rule_id === 'PL-FURN-04')!;
    expect(c.basis).toBe('assumption');
    expect(c.source).toBe(DEFAULT_RULES.bed_side.source);
    expect(fs.find((f) => f.rule_id === 'PL-FURN-02')!.basis).toBe('geometric');
    expect(furnitureFindings(bedroomPlan())).toEqual([]);
  });
});
