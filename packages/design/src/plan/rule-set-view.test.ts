import type { PlanScene, PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { checksView, NOT_CHECKED_SITE } from './checks-view';
import { applyPlanCommands } from './commands';
import { CITY_ROOM_OVERRIDES } from './india/rooms';
import { createBlankPlan } from './model';
import {
  cityRuleSetSentence,
  missingSiteRules,
  MISSING_RULE_WHY,
  ROOM_MINIMUMS_NOTE,
  RULE_SET_COPY,
  ruleSetsInUse,
  ruleSetsPhoneLine,
} from './rule-set-view';
import { nationalRuleSet, rectSite } from './site';
import {
  type CityRuleSetAliases,
  NATIONAL_MBBL_2016_ROWS,
  NATIONAL_RULE_SET,
  SITE_RULES_VERSION,
  type SiteRuleSetData,
} from './site-rules';
import { validatePlan } from './validate';

/** BF-121: which rule books the checks used (D-BF-1210 to D-BF-1213). */

const prov = { source: 'user' as const, confidence: null, uncertainty_mm: 10, note: null };
const road = (edge_index: number, value_mm = 9_000) => ({
  edge_index,
  road_width_mm: { value_mm, provenance: prov },
});
const siteOf = (rule_set: PlanSite['rule_set'], w = 9_000, d = 15_000): PlanSite => ({
  ...rectSite(w, d, 'user'),
  road_edges: [road(0)],
  rule_set,
});
const sceneWith = (site: PlanSite | null): PlanScene =>
  applyPlanCommands(createBlankPlan('Test'), [
    ...(site ? [{ type: 'set_site' as const, site }] : []),
    {
      type: 'add_rect_room',
      x_mm: 1_000,
      y_mm: 1_000,
      w_mm: 3_500,
      h_mm: 3_500,
      name: 'Living',
      room_type: 'living',
    },
  ]);

/** A test fixture city set (never shipped): one national row restated as a city row. */
const FIXTURE: SiteRuleSetData = {
  id: 'test-city',
  kind: 'city',
  title: 'Testpur Building Rules',
  jurisdiction: 'Testpur (fixture)',
  version: SITE_RULES_VERSION,
  sources_read_on: '2026-11-01',
  review_due: '2026-12-01',
  rows: [
    {
      ...NATIONAL_MBBL_2016_ROWS[0]!,
      rule_id: 'TEST-01',
      source_title: 'Testpur Building Rules',
      source_edition_or_year: '2020',
      accessed_on: '2026-11-01',
      review_due: '2026-12-01',
    },
  ],
};
const ALIASES: CityRuleSetAliases[] = [
  { rule_set_id: 'test-city', aliases: ['Testpur', 'Test Pur'] },
];
const fx = { citySets: [FIXTURE], cityAliases: ALIASES };

describe('plot limits', () => {
  it('national guidance: the exact line, checked source, plus your numbers for the edges', () => {
    const sets = ruleSetsInUse(
      sceneWith(siteOf(nationalRuleSet({ front: 1_000, rear: 1_000, side: 0 }))),
      null,
    );
    const plot = sets.filter((s) => s.scope === 'plot');
    expect(plot.map((s) => s.kind)).toEqual(['national', 'your_numbers']);
    expect(plot[0]!.line).toBe(
      "Plot limits: National guidance: Model Building Bye-Laws 2016. This is a national model, not your city's own rules.",
    );
    expect(plot[0]!.title).toBe(NATIONAL_RULE_SET.title);
    expect(plot[0]!.verified).toBe(true);
    expect(plot[0]!.read_on).toBe(NATIONAL_RULE_SET.sources_read_on);
    expect(plot[0]!.review_due).toBe(NATIONAL_RULE_SET.review_due);
    expect(plot[0]!.edition).toBe('2016 (TCPO; revision of MBBL 2004)');
    expect(plot[0]!.checked).toBe(true);
    expect(plot[1]!.line).toBe('Open space at the plot edges: your numbers, typed in plot setup.');
    expect(plot[1]!.verified).toBe(false);
  });

  it('a city set: its title, edition and read date', () => {
    const sets = ruleSetsInUse(
      sceneWith(siteOf({ kind: 'city', id: 'test-city', version: SITE_RULES_VERSION })),
      null,
      fx,
    );
    const plot = sets.find((s) => s.scope === 'plot')!;
    expect(plot.kind).toBe('city');
    expect(plot.line).toBe('Plot limits: Testpur Building Rules, 2020, read 1 Nov 2026.');
    expect(plot.verified).toBe(true);
    expect(ruleSetsPhoneLine(sets)).toBe('Rules: Testpur Building Rules');
  });

  it('your numbers: the edges line, and the limits line when limits were typed', () => {
    const custom = {
      kind: 'custom' as const,
      setbacks_mm: { front: 1_000, rear: 1_000, side: 0 },
      ground_coverage_pct: 60,
      far: null,
      max_height_mm: null,
      max_floors: null,
    };
    const sets = ruleSetsInUse(sceneWith(siteOf(custom)), null);
    expect(sets.filter((s) => s.scope === 'plot').map((s) => s.line)).toEqual([
      RULE_SET_COPY.your_numbers,
      RULE_SET_COPY.your_limits,
    ]);
    expect(ruleSetsPhoneLine(sets)).toBe('Rules: your numbers');
    const bare = ruleSetsInUse(sceneWith(siteOf({ ...custom, ground_coverage_pct: null })), null);
    expect(bare.filter((s) => s.scope === 'plot').map((s) => s.kind)).toEqual(['your_numbers']);
  });

  it('a city set Tatva does not have falls back to the national line, source not yet checked', () => {
    const sets = ruleSetsInUse(
      sceneWith(siteOf({ kind: 'city', id: 'nowhere', version: SITE_RULES_VERSION })),
      null,
    );
    const plot = sets.find((s) => s.scope === 'plot')!;
    expect(plot.kind).toBe('national');
    expect(plot.line).toBe(RULE_SET_COPY.national);
    expect(plot.verified).toBe(false);
    expect(plot.checked).toBe(false);
    expect(plot.note).toBe(RULE_SET_COPY.unavailable);
  });

  it('no plot: the set that would be used, marked not used, with the city sentence', () => {
    const none = ruleSetsInUse(sceneWith(null), null);
    expect(none[0]!.kind).toBe('national');
    expect(none[0]!.checked).toBe(false);
    expect(none[0]!.note).toBe(RULE_SET_COPY.not_set_up);
    expect(ruleSetsPhoneLine(none)).toBe('Rules: national guidance');

    const unknown = ruleSetsInUse(sceneWith(null), { city: 'Pune', city_rule_set_id: null });
    expect(unknown[0]!.kind).toBe('national');
    expect(unknown[0]!.note).toBe(
      'We do not have checked rules for Pune yet, so we use the national guidance. Your local authority has the final word. The plot is not set up yet, so these plot limits were not used.',
    );

    const known = ruleSetsInUse(sceneWith(null), { city: 'test pur', city_rule_set_id: null }, fx);
    expect(known[0]!.kind).toBe('city');
    expect(known[0]!.note).toContain('We use Testpur Building Rules for your plot.');
  });

  it('due date: past review_due shows the due line (matches PL-SITE-06)', () => {
    const scene = sceneWith(siteOf({ kind: 'city', id: 'test-city', version: SITE_RULES_VERSION }));
    expect(ruleSetsInUse(scene, null, { ...fx, today: '2026-11-15' })[0]!.due).toBe(false);
    expect(ruleSetsInUse(scene, null, { ...fx, today: '2026-12-02' })[0]!.due).toBe(true);
    expect(ruleSetsInUse(scene, null, fx)[0]!.due).toBe(false);
    const national = ruleSetsInUse(
      sceneWith(siteOf(nationalRuleSet({ front: 0, rear: 0, side: 0 }))),
      null,
      { today: '2027-05-09' },
    );
    expect(national[0]!.due).toBe(NATIONAL_RULE_SET.review_due < '2027-05-09');
    expect(RULE_SET_COPY.due).toBe('These rules are due to be checked again.');
  });
});

describe('room sizes (D-BF-1210)', () => {
  it('names the Haryana Building Code 2017 for every city, with the note', () => {
    expect(Object.keys(CITY_ROOM_OVERRIDES)).toEqual([]);
    for (const scene of [
      sceneWith(null),
      sceneWith(siteOf(nationalRuleSet({ front: 0, rear: 0, side: 0 }))),
      sceneWith(siteOf({ kind: 'city', id: 'test-city', version: SITE_RULES_VERSION })),
    ]) {
      const rooms = ruleSetsInUse(scene, { city: 'Pune', city_rule_set_id: null }, fx).find(
        (s) => s.scope === 'rooms',
      )!;
      expect(rooms.kind).toBe('state_code');
      expect(rooms.title).toBe('Haryana Building Code 2017');
      expect(rooms.line).toBe(
        'Room sizes: Haryana Building Code 2017. Used for every city until Tatva has checked rules for yours.',
      );
      expect(rooms.note).toBe(ROOM_MINIMUMS_NOTE);
      expect(rooms.verified).toBe(true);
      // The read date of the HBC values is not recorded in the source registry: never invented.
      expect(rooms.read_on).toBeNull();
    }
  });
});

describe('city sentences', () => {
  it('match and no match, exact copy; nothing with no city', () => {
    expect(cityRuleSetSentence('Pune')).toBe(
      'We do not have checked rules for Pune yet, so we use the national guidance. Your local authority has the final word.',
    );
    // BF-197: Gurugram has checked rules now.
    expect(cityRuleSetSentence('Gurgaon')).toBe(
      'We use Haryana Building Code 2017 (Gurugram) for your plot.',
    );
    expect(cityRuleSetSentence('Testpur', fx)).toBe('We use Testpur Building Rules for your plot.');
    expect(cityRuleSetSentence('  ')).toBeNull();
    expect(cityRuleSetSentence(null)).toBeNull();
  });
});

describe('not checked: no rule in the set in use (requirement 4)', () => {
  it('no site: nothing here; BF-120 item stands once, with the rule set reason', () => {
    const scene = sceneWith(null);
    expect(missingSiteRules(scene)).toEqual([]);
    const v = checksView(scene, validatePlan(scene));
    const site = v.not_checked.filter((n) => n.title === NOT_CHECKED_SITE.title);
    expect(site).toHaveLength(1);
    expect(site[0]!.rule_set).toBe(
      'Rules that will be used: National guidance: Model Building Bye-Laws 2016.',
    );
    // Once per check family: no family appears twice.
    const titles = v.not_checked.map((n) => n.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(v.rule_sets?.map((r) => r.scope)).toEqual(['plot', 'rooms']);
  });

  it('a site with no rule set: each plot limit is not checked once', () => {
    const scene = sceneWith(siteOf(null));
    const missing = missingSiteRules(scene);
    expect(missing.map((m) => m.key)).toEqual([
      'rule:setbacks',
      'rule:ground_coverage_pct',
      'rule:far',
      'rule:height',
    ]);
    expect(missing.every((m) => m.why === MISSING_RULE_WHY)).toBe(true);
    const v = checksView(scene, validatePlan(scene));
    const titles = v.not_checked.map((n) => n.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(v.not_checked.filter((n) => n.key.startsWith('rule:'))).toHaveLength(4);
  });

  it('national guidance on a mid-size plot: only limits with no matching row are listed', () => {
    const scene = sceneWith(siteOf(nationalRuleSet({ front: 1_000, rear: 1_000, side: 0 })));
    const keys = missingSiteRules(scene).map((m) => m.key);
    expect(keys).not.toContain('rule:setbacks');
    for (const k of keys)
      expect(['rule:ground_coverage_pct', 'rule:far', 'rule:height']).toContain(k);
  });
});
