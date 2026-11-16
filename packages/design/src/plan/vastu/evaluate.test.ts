import type { Facing, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { createBlankPlan } from '../model';
import { compassZone, validatePlan } from '../validate';
import { ALL_MATCH, room, vastuPlan } from './__fixtures__/plans';
import { evaluateVastu, vastuPlanLabel, withAlternativeSuggested } from './evaluate';
import { DEFAULT_VASTU_RULES } from './rules';
import type { VastuRule } from './types';
import {
  VASTU_ASSUMED_NORTH_TEXT,
  VASTU_MODE_OFF_TEXT,
  VASTU_NO_AREA_TEXT,
  VASTU_NO_DIRECTION_TEXT,
  VASTU_NOT_APPLICABLE_TEXT,
  vastuMissingElementText,
} from './words';

const FOLLOW = { vastu_mode: 'follow' as const };
const byRule = (plan: PlanScene, rules?: readonly VastuRule[]) =>
  Object.fromEntries(evaluateVastu(plan, FOLLOW, { rules }).results.map((r) => [r.rule_id, r]));

/** Each default rule's room and its recommended cell on the 9 m square (bearing 0). */
const CASES = [
  // BF-195: the kitchen also matches in the north-west (SD-13 option A), so `wrong` is the north.
  { id: 'VR-ROOM-05', type: 'kitchen', name: 'Kitchen', cell: 'se', wrong: 'n', words: 'kitchen' },
  {
    id: 'VR-ROOM-02',
    type: 'master_bedroom',
    name: 'Master bedroom',
    cell: 'sw',
    wrong: 'ne',
    words: 'master bedroom',
  },
  { id: 'VR-ROOM-07', type: 'pooja', name: 'Pooja', cell: 'ne', wrong: 'sw', words: 'pooja room' },
] as const;

/** A room whose centre is in the cell beside the recommended one, with 3/8 of it inside. */
const PARTLY: Record<string, { x: number; y: number }> = {
  se: { x: 3_500, y: 6_000 },
  sw: { x: 1_500, y: 6_000 },
  ne: { x: 3_500, y: 0 },
};

describe('BF-191 evaluateVastu: five statuses for each default rule', () => {
  for (const c of CASES) {
    const rule = DEFAULT_VASTU_RULES.find((r) => r.id === c.id)!;

    it(`${c.id} matches when the centroid is in ${c.cell}`, () => {
      const r = byRule(vastuPlan([room(c.name, c.type, c.cell)], { facing: 'north' }))[c.id]!;
      expect(r).toMatchObject({
        status: 'matches',
        reason: 'centroid_in_zone',
        zone: c.cell,
        text: rule.homeowner_text.satisfied,
        tradition_id: 'vastu-popular-practice',
      });
      expect(r.shares![c.cell]).toBeCloseTo(1, 9);
      expect(r.sources.length).toBeGreaterThanOrEqual(2);
    });

    it(`${c.id} partly matches when a third or more is in ${c.cell}`, () => {
      const at = PARTLY[c.cell]!;
      const plan = vastuPlan(
        [{ name: c.name, type: c.type, x: at.x, y: at.y, w: 4_000, h: 3_000 }],
        { facing: 'north' },
      );
      const r = byRule(plan)[c.id]!;
      expect(r.status).toBe('partly_matches');
      expect(r.reason).toBe('share_in_zone');
      expect(r.accepted_share).toBeCloseTo(0.375, 6);
      expect(r.text).toContain(`Part of your ${c.words}`);
    });

    it(`${c.id} does not match in ${c.wrong}`, () => {
      const r = byRule(vastuPlan([room(c.name, c.type, c.wrong)], { facing: 'north' }))[c.id]!;
      expect(r).toMatchObject({
        status: 'does_not_match',
        reason: 'outside_zone',
        zone: c.wrong,
        text: rule.homeowner_text.not_satisfied,
      });
    });

    it(`${c.id} is not applicable when its conditions are false`, () => {
      const conditioned: VastuRule = {
        ...rule,
        conditions: [{ field: 'facing', op: 'equals', value: 's' }],
      };
      const plan = vastuPlan([room(c.name, c.type, c.cell)], { facing: 'north' });
      expect(byRule(plan, [conditioned])[c.id]).toMatchObject({
        status: 'not_applicable',
        reason: 'conditions_false',
        text: VASTU_NOT_APPLICABLE_TEXT,
      });
      const twoFloors: VastuRule = {
        ...rule,
        conditions: [{ field: 'floors', op: 'at_least', value: 2 }],
      };
      expect(byRule(plan, [twoFloors])[c.id]!.status).toBe('not_applicable');
      // A facing condition with no facing known is Not evaluated, never Not applicable.
      const north = { bearing_deg: 0, source: 'user' as const, note: null };
      const noFacing = vastuPlan([room(c.name, c.type, c.cell)], { facing: null, north });
      expect(byRule(noFacing, [conditioned])[c.id]).toMatchObject({
        status: 'not_evaluated',
        reason: 'condition_unknown',
      });
    });

    it(`${c.id} is not evaluated with no direction, or with no ${c.words}`, () => {
      const none = byRule(vastuPlan([room(c.name, c.type, c.cell)], { facing: null }))[c.id]!;
      expect(none).toMatchObject({
        status: 'not_evaluated',
        reason: 'no_direction',
        text: VASTU_NO_DIRECTION_TEXT,
      });
      const missing = byRule(vastuPlan([room('Study', 'study', c.cell)], { facing: 'north' }))[
        c.id
      ]!;
      expect(missing).toMatchObject({
        status: 'not_evaluated',
        reason: 'element_missing',
        text: vastuMissingElementText(c.words),
      });
      expect(missing.text).toBe(`Not evaluated: there is no ${c.words} in this plan.`);
    });
  }

  it('a room not closed by walls is not evaluated (room_not_closed)', () => {
    const plan = vastuPlan([room('Kitchen', 'kitchen', 'se')], { facing: 'north' });
    const open = { ...plan, walls: plan.walls.slice(1) };
    expect(byRule(open)['VR-ROOM-05']).toMatchObject({
      status: 'not_evaluated',
      reason: 'room_not_closed',
    });
  });

  it('with no area every rule is not evaluated (no_area)', () => {
    const blank = { ...createBlankPlan('x'), facing: 'north' as const };
    const r = evaluateVastu(blank, FOLLOW);
    expect(r.results).toHaveLength(30);
    // Directional rules that can be read need an area; the rest are advice (BF-195).
    const read = r.results.filter(
      (x) => x.direction && x.reason !== 'not_modelled_yet' && x.reason !== 'custom_check',
    );
    expect(read.length).toBeGreaterThanOrEqual(3);
    for (const x of read)
      expect(x).toMatchObject({
        status: 'not_evaluated',
        reason: 'no_area',
        text: VASTU_NO_AREA_TEXT,
      });
    expect(r.results.every((x) => x.status === 'not_evaluated')).toBe(true);
  });

  it('with neither north nor facing every directional rule is not evaluated', () => {
    const r = evaluateVastu(vastuPlan(ALL_MATCH, { facing: null }), FOLLOW);
    expect(r.north).toBeNull();
    expect(r.label).toBe('Not evaluated');
    for (const x of r.results) {
      expect(x.status).toBe('not_evaluated');
      // BF-195: custom (advice) rules say so; every other directional rule waits on a direction.
      if (x.reason !== 'custom_check') {
        expect(x.direction).not.toBeNull();
        expect(x.reason).toBe('no_direction');
      }
    }
  });

  it('with facing only the results carry assumed: true and the assumed text', () => {
    const r = evaluateVastu(vastuPlan(ALL_MATCH, { facing: 'north' }), FOLLOW);
    expect(r.assumed).toBe(true);
    expect(r.assumed_text).toBe(VASTU_ASSUMED_NORTH_TEXT);
    expect(r.north).toMatchObject({ source: 'from_facing', assumed: true });
    expect(r.label).toBe('Matches selected preferences');
    const set = evaluateVastu(
      vastuPlan(ALL_MATCH, {
        facing: 'north',
        north: { bearing_deg: 0, source: 'user', note: null },
      }),
      FOLLOW,
    );
    expect(set.assumed).toBe(false);
    expect(set.assumed_text).toBeNull();
  });

  it('a stored north wins over the facing for zones', () => {
    // North to the left of the drawing (270): the bottom-right cell is the south-west.
    const plan = vastuPlan([room('Kitchen', 'kitchen', 'se')], {
      facing: 'north',
      north: { bearing_deg: 270, source: 'user', note: null },
    });
    expect(byRule(plan)['VR-ROOM-05']).toMatchObject({ zone: 'sw', status: 'does_not_match' });
  });

  it('mode off: the default rules say you chose not to use Vastu; unknown: nothing', () => {
    const plan = vastuPlan(ALL_MATCH);
    const off = evaluateVastu(plan, { vastu_mode: 'off' });
    expect(off.results.map((r) => r.text)).toEqual([
      VASTU_MODE_OFF_TEXT,
      VASTU_MODE_OFF_TEXT,
      VASTU_MODE_OFF_TEXT,
    ]);
    expect(off.label).toBe('Not evaluated');
    expect(evaluateVastu(plan, { vastu_mode: 'unknown' }).results).toEqual([]);
  });

  it('labels the plan from the rules, weighted by priority', () => {
    const at = (cells: [string, string, string]) =>
      evaluateVastu(
        vastuPlan([
          room('Kitchen', 'kitchen', cells[0]),
          room('Master bedroom', 'master_bedroom', cells[1]),
          room('Pooja', 'pooja', cells[2]),
        ]),
        FOLLOW,
      ).label;
    expect(at(['se', 'sw', 'ne'])).toBe('Matches selected preferences');
    expect(at(['se', 'sw', 'nw'])).toBe('Mostly aligned');
    expect(at(['se', 'nw', 'n'])).toBe('Needs attention');
    expect(vastuPlanLabel([])).toBe('Not evaluated');
    expect(vastuPlanLabel([{ status: 'matches', priority: 'optional' }], true)).toBe(
      'Alternative suggested',
    );
    const r = withAlternativeSuggested(evaluateVastu(vastuPlan(ALL_MATCH), FOLLOW));
    expect(r).toMatchObject({ alternative_suggested: true, label: 'Alternative suggested' });
  });

  it('reads only the preferences kept on, old ids included', () => {
    const r = evaluateVastu(vastuPlan(ALL_MATCH), {
      vastu_mode: 'follow',
      vastu_preferences: ['PL-VASTU-03', 'PL-VASTU-99'],
    });
    // BF-195 (D-BF-1953): the choices narrow the three defaults; the option A rules stay on.
    const defaults = r.results.filter((x) => x.legacy_id !== null);
    expect(defaults.map((x) => [x.rule_id, x.legacy_id])).toEqual([['VR-ROOM-07', 'PL-VASTU-03']]);
    expect(r.results).toHaveLength(28);
  });

  it('candidate check types it cannot read yet are not evaluated (not_modelled_yet)', () => {
    const fixture = DEFAULT_VASTU_RULES[0]!;
    const asCheck = (check: VastuRule['check'], element: string): VastuRule => ({
      ...fixture,
      id: 'VR-INT-99',
      element,
      check,
    });
    const r = evaluateVastu(vastuPlan(ALL_MATCH), FOLLOW, {
      rules: [
        asCheck('zone_of_fixture', 'basin_shower'),
        asCheck('centre_open', 'centre'),
        asCheck('zone_of_opening', 'window'),
        asCheck('zone_of_area_centroid', 'store'),
        asCheck('custom', 'bed'),
      ],
    });
    expect(r.results.map((x) => x.reason)).toEqual([
      'not_modelled_yet',
      'not_modelled_yet',
      'not_modelled_yet',
      'not_modelled_yet',
      'custom_check',
    ]);
    expect(r.results[0]!.text).toBe(
      'Not evaluated yet: Tatva cannot check basin and shower placement yet.',
    );
  });
});

describe('BF-191 orientation groups (15 section 2): entrance facing each way', () => {
  const corners = ['nw', 'ne', 'sw', 'se'] as const;
  for (const facing of ['north', 'east', 'south', 'west'] as Facing[]) {
    it(`facing ${facing}: corner rooms read the same quarter as the v1 method`, () => {
      for (const cell of corners) {
        const plan = vastuPlan([room('Kitchen', 'kitchen', cell)], { facing });
        const v2 = byRule(plan)['VR-ROOM-05']!;
        const u = cell.endsWith('w') ? 1 / 6 : 5 / 6;
        const v = cell.startsWith('n') ? 1 / 6 : 5 / 6;
        expect(v2.zone, `${facing} ${cell}`).toBe(compassZone(facing, u, v));
        expect(v2.status).toBe(v2.zone === 'se' || v2.zone === 'nw' ? 'matches' : 'does_not_match');
      }
    });
  }
});

describe('BF-191 validatePlan wiring', () => {
  const plan = vastuPlan([
    room('Kitchen', 'kitchen', 'n'),
    room('Master bedroom', 'master_bedroom', 'sw'),
    room('Pooja', 'pooja', 'ne'),
  ]);

  it('v1 by default: PL-VASTU findings, no VR findings', () => {
    const ids = validatePlan(plan).map((f) => f.rule_id);
    expect(ids).toContain('PL-VASTU-01');
    expect(ids.some((i) => i.startsWith('VR-'))).toBe(false);
    expect(validatePlan(plan)).toEqual(validatePlan(plan, undefined, { vastuEngine: 'v1' }));
  });

  it('v2 when asked: VR findings as info preferences, with the assumed text', () => {
    const f = validatePlan(plan, undefined, { vastuEngine: 'v2' });
    expect(f.some((x) => x.rule_id.startsWith('PL-VASTU'))).toBe(false);
    const k = f.find((x) => x.rule_id === 'VR-ROOM-05')!;
    expect(k).toMatchObject({ severity: 'info', basis: 'preference' });
    expect(k.message).toContain('in the north.');
    expect(k.message).toContain(VASTU_ASSUMED_NORTH_TEXT);
    expect(f.some((x) => x.rule_id === 'VR-ROOM-02' || x.rule_id === 'VR-ROOM-07')).toBe(false);
    // BF-195: only rules that can be read raise findings, each a preference.
    for (const x of f.filter((y) => y.rule_id.startsWith('VR-')))
      expect(x).toMatchObject({ severity: 'info', basis: 'preference' });
    const off = { ...plan, brief: { ...plan.brief!, vastu: false } };
    expect(
      validatePlan(off, undefined, { vastuEngine: 'v2' }).some((x) => x.rule_id.startsWith('VR-')),
    ).toBe(false);
  });

  it('same input, same report (no clock, no randomness)', () => {
    const a = evaluateVastu(plan, FOLLOW);
    const b = evaluateVastu(structuredClone(plan), FOLLOW);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
