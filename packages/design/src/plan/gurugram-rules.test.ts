import type { PlanScene, PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands } from './commands';
import { createBlankPlan } from './model';
import { missingSiteRules, RULE_SET_COPY, ruleSetsInUse, ruleSetsPhoneLine } from './rule-set-view';
import { nationalRuleSet, rectSite, resolveSiteRules } from './site';
import {
  CITY_RULE_SETS,
  GURUGRAM_HBC_2017_ROWS,
  GURUGRAM_RULE_SET,
  SITE_RULES_VERSION,
  type SiteRuleParameter,
} from './site-rules';
import { validatePlan } from './validate';

/**
 * BF-197 (D-BF-1970 to D-BF-1975): the Gurugram rows, read in the Haryana Building Code 2017
 * consolidated to 13.08.2026 (TCP Haryana) on 16 Nov 2026. Expected values are the printed
 * table, typed here a second time so a copying slip in the data fails a test.
 */

const HBC_URL = 'https://tcpharyana.gov.in/Haryana%20Building%20Code/hbc2017_upto_13082026.pdf';
const prov = { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null };
const site = (w: number, d: number, rule_set: PlanSite['rule_set']): PlanSite => ({
  ...rectSite(w, d, 'user'),
  road_edges: [{ edge_index: 0, road_width_mm: { value_mm: 9_000, provenance: prov } }],
  rule_set,
});
const GURUGRAM = { kind: 'city' as const, id: GURUGRAM_RULE_SET.id, version: SITE_RULES_VERSION };
const sceneWith = (s: PlanSite | null, roomW = 3_500, roomD = 3_500): PlanScene =>
  applyPlanCommands(createBlankPlan('Test'), [
    ...(s ? [{ type: 'set_site' as const, site: s }] : []),
    {
      type: 'add_rect_room',
      x_mm: 1_000,
      y_mm: 1_000,
      w_mm: roomW,
      h_mm: roomD,
      name: 'Living',
      room_type: 'living',
    },
  ]);

describe('Gurugram rows: provenance', () => {
  it('every row has the official URL, a read date, a clause, a re-read date and plain words', () => {
    expect(GURUGRAM_HBC_2017_ROWS).toHaveLength(24);
    expect(new Set(GURUGRAM_HBC_2017_ROWS.map((r) => r.rule_id)).size).toBe(24);
    for (const r of GURUGRAM_HBC_2017_ROWS) {
      expect(r.url).toBe(HBC_URL);
      expect(new URL(r.url).hostname).toBe('tcpharyana.gov.in');
      expect(r.accessed_on).toBe('2026-11-16');
      expect(r.review_due).toBe('2027-02-16');
      expect(r.clause).toMatch(/^6\.3\(3\)\(i\)\(a\)/);
      expect(r.clause).toMatch(/p\.\d+/);
      expect(r.verification).toBe('VERIFIED');
      expect(r.source_title).toBe('Haryana Building Code 2017');
      expect(r.source_edition_or_year).toBe('consolidated with amendments up to 13.08.2026');
      expect(r.jurisdiction).toMatchObject({
        state: 'Haryana',
        city: 'Gurugram',
        legal_force: 'statutory',
      });
      expect(r.applies_to.use).toBe('residential_plotted');
      expect(r.notes).toMatch(/zoning plan/);
      expect(r.notes).not.toContain(String.fromCharCode(0x2014));
    }
    expect(GURUGRAM_RULE_SET).toMatchObject({
      kind: 'city',
      sources_read_on: '2026-11-16',
      review_due: '2027-02-16',
    });
    expect(CITY_RULE_SETS).toContain(GURUGRAM_RULE_SET);
  });

  it('values are the printed table (Code 6.3(3)(i)(a), p.39; Note VII, p.40)', () => {
    const v = (p: SiteRuleParameter) =>
      GURUGRAM_HBC_2017_ROWS.filter((r) => r.parameter === p).map((r) => [
        r.applies_to.plot_area_m2.min_exclusive,
        r.applies_to.plot_area_m2.max_inclusive,
        r.value,
      ]);
    expect(v('ground_coverage_pct')).toEqual([
      [null, 100, 75],
      [100, 250, 75],
      [250, 350, 66],
      [350, 500, 66],
      [500, 1000, 66],
    ]);
    expect(v('far')).toEqual([
      [null, 100, 165],
      [100, 250, 145],
      [250, 350, 130],
      [350, 500, 120],
      [500, 1000, 100],
    ]);
    expect(v('max_height_mm').map((x) => x[2])).toEqual([16500, 16500, 16500, 16500, 16500]);
    expect(v('setback_front_mm')).toEqual([
      [null, 75, 1000],
      [75, 150, 1500],
      [150, 250, 2000],
      [250, null, 3000],
    ]);
    expect(v('setback_rear_mm')).toEqual([
      [null, 75, 1500],
      [75, 150, 2000],
      [150, 250, 2000],
      [250, null, 3000],
    ]);
    expect(v('max_dwelling_units')).toEqual([[null, 1000, 4]]);
    // Not in the code's table: side setbacks and a floor count are never invented.
    expect(v('setback_side_mm')).toEqual([]);
    expect(v('max_floors')).toEqual([]);
  });

  it('no two rows ever match one limit on any plot size', () => {
    for (let m2 = 20; m2 <= 1_200; m2 += 5) {
      const s = site(10_000, m2 * 100, GURUGRAM);
      expect(resolveSiteRules(s).ambiguities, `${m2} m²`).toEqual([]);
    }
  });
});

describe('a plan marked Gurugram uses the Gurugram rows', () => {
  it('9 m by 15 m (135 m²): slab 2 and setback row 2, as regulation with the clause', () => {
    const r = resolveSiteRules(site(9_000, 15_000, GURUGRAM));
    expect(r.kind).toBe('city');
    expect(r.title).toBe('Haryana Building Code 2017 (Gurugram)');
    expect(r.unavailable).toBeNull();
    expect(r.ground_coverage_pct).toMatchObject({
      value: 75,
      basis: 'regulation',
      rule_id: 'HR-GGN-HBC17-PLOT-GC-02',
      url: HBC_URL,
    });
    expect(r.ground_coverage_pct!.source).toBe(
      'Haryana Building Code 2017, clause 6.3(3)(i)(a), table row 2, p.39, read 16 Nov 2026',
    );
    expect(r.far).toMatchObject({ value: 1.45, rule_id: 'HR-GGN-HBC17-PLOT-FAR-02' });
    expect(r.max_height_mm).toMatchObject({ value: 16_500 });
    expect(r.max_floors).toBeNull();
    expect(r.setbacks.front).toMatchObject({
      value: 1_500,
      rule_id: 'HR-GGN-HBC17-PLOT-SB-FRONT-02',
    });
    expect(r.setbacks.rear).toMatchObject({
      value: 2_000,
      rule_id: 'HR-GGN-HBC17-PLOT-SB-REAR-02',
    });
    expect(r.setbacks.side).toBeNull();
    expect(r.notes).toContain(
      'No Haryana Building Code 2017 (Gurugram) row covers the side setback of a 135 m² plot.',
    );
  });

  it('band edges: exactly 100 m² is slab 1; 250 m² is slab 2 with setback row 3; over 1000 m² has no coverage', () => {
    expect(resolveSiteRules(site(10_000, 10_000, GURUGRAM)).far!.value).toBe(1.65);
    const r250 = resolveSiteRules(site(10_000, 25_000, GURUGRAM));
    expect(r250.far!.value).toBe(1.45);
    expect(r250.setbacks.front!.rule_id).toBe('HR-GGN-HBC17-PLOT-SB-FRONT-03');
    const big = resolveSiteRules(site(40_000, 30_000, GURUGRAM));
    expect(big.ground_coverage_pct).toBeNull();
    expect(big.setbacks.front!.value).toBe(3_000);
    expect(big.notes.join(' ')).toMatch(/row covers the ground coverage of a 1,200 m² plot/);
  });

  it('the checks cite the Gurugram row: coverage over 75 per cent on a 135 m² plot', () => {
    const scene = sceneWith(site(9_000, 15_000, GURUGRAM), 8_000, 13_000);
    const f = validatePlan(scene).find((x) => x.rule_id === 'PL-SITE-02');
    expect(f).toBeDefined();
    expect(f!.basis).toBe('regulation');
    expect(f!.message).toMatch(/the limit used is 75 per cent/);
    expect(f!.source).toMatch(/Haryana Building Code 2017, clause 6.3\(3\)\(i\)\(a\), table row 2/);
  });

  it('the same plan on the national set keeps the national rows (no Gurugram row applies)', () => {
    const national = sceneWith(
      site(9_000, 15_000, nationalRuleSet({ front: 0, rear: 0, side: 0 })),
      8_000,
      13_000,
    );
    const sources = validatePlan(national)
      .map((x) => x.source ?? '')
      .join(' ');
    expect(sources).not.toMatch(/Haryana Building Code 2017, clause 6\.3/);
    expect(resolveSiteRules(national.site!).ground_coverage_pct!.rule_id).toMatch(/^NAT-IN-/);
  });
});

describe('rules card for Gurugram (BF-121 card, BF-197 data)', () => {
  it('a Gurugram plot: city line, checked source, rooms named as the state code, side not checked', () => {
    const sets = ruleSetsInUse(sceneWith(site(9_000, 15_000, GURUGRAM)), null, {
      today: '2026-11-16',
    });
    const plot = sets.find((s) => s.scope === 'plot')!;
    expect(plot.kind).toBe('city');
    expect(plot.line).toBe(
      'Plot limits: Haryana Building Code 2017 (Gurugram), consolidated with amendments up to 13.08.2026, read 16 Nov 2026.',
    );
    expect(plot.verified).toBe(true);
    expect(plot.due).toBe(false);
    const rooms = sets.find((s) => s.scope === 'rooms')!;
    expect(rooms.line).toBe(
      'Room sizes: Haryana Building Code 2017, the state code that applies in Gurugram.',
    );
    expect(rooms.note).toBeNull();
    expect(ruleSetsPhoneLine(sets)).toBe('Rules: Haryana Building Code 2017 (Gurugram)');
    expect(missingSiteRules(sceneWith(site(9_000, 15_000, GURUGRAM))).map((m) => m.key)).toEqual([
      'rule:side_setback',
    ]);
  });

  it('typed "Gurgaon" with no plot: the Gurugram set would be used, marked not used', () => {
    const sets = ruleSetsInUse(sceneWith(null), {
      city: 'Gurgaon',
      city_rule_set_id: GURUGRAM_RULE_SET.id,
    });
    expect(sets[0]!.kind).toBe('city');
    expect(sets[0]!.checked).toBe(false);
    expect(sets[0]!.note).toBe(
      `We use Haryana Building Code 2017 (Gurugram) for your plot. ${RULE_SET_COPY.not_set_up}`,
    );
    expect(sets.find((s) => s.scope === 'rooms')!.line).toMatch(/applies in Gurugram/);
  });

  it('another city keeps the national guidance and the every-city room note', () => {
    const sets = ruleSetsInUse(sceneWith(null), { city: 'Pune', city_rule_set_id: null });
    expect(sets[0]!.kind).toBe('national');
    expect(sets.find((s) => s.scope === 'rooms')!.line).toBe(RULE_SET_COPY.rooms);
  });
});
