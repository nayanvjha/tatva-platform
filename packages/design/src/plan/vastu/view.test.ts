import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from '../commands';
import { checksView } from '../checks-view';
import { vastuWordingOk } from '../india/vastu';
import { emptyRequirements } from '../requirements';
import { validatePlan } from '../validate';
import { ALL_MATCH, room, vastuPlan } from './__fixtures__/plans';
import { DEFAULT_VASTU_RULES } from './rules';
import {
  isVastuOutcomeQuestion,
  northAnnouncement,
  northBearingWords,
  parseBearing,
  proposedVastuRows,
  shareWords,
  toggleVastuPreference,
  VASTU_VIEW_COPY,
  vastuRoomZoneLines,
  vastuSectionView,
  vastuSettingRows,
  vastuSettingsOf,
  vastuViewStrings,
} from './view';
import { VASTU_CUSTOM_TEXT, VASTU_MODE_OFF_TEXT, VASTU_NO_DIRECTION_TEXT } from './words';

/** BF-193: the Vastu section in the checks (D-BF-1932 to D-BF-1936). */

const req = (patch: Partial<ReturnType<typeof emptyRequirements>> = {}) => ({
  ...emptyRequirements(),
  ...patch,
});

describe('settings', () => {
  it('the brief wins; a brief with Vastu off is "not chosen" only when the requirements say so', () => {
    const plan = vastuPlan(ALL_MATCH);
    expect(vastuSettingsOf(plan, null).vastu_mode).toBe('follow');
    expect(
      vastuSettingsOf({ brief: { ...plan.brief!, vastu: true, vastu_mode: 'practical' } }, null)
        .vastu_mode,
    ).toBe('practical');
    const off = { brief: { ...plan.brief!, vastu: false } };
    expect(vastuSettingsOf(off, null).vastu_mode).toBe('off');
    expect(vastuSettingsOf(off, req({ vastu_mode: 'unknown' })).vastu_mode).toBe('unknown');
    expect(vastuSettingsOf({ brief: null }, null).vastu_mode).toBe('unknown');
    expect(vastuSettingsOf({ brief: null }, req({ vastu_mode: 'practical' })).vastu_mode).toBe(
      'practical',
    );
  });
});

describe('section states', () => {
  it('not chosen: the SD-26 fallback line; off: the off line', () => {
    const none = vastuSectionView(vastuPlan(ALL_MATCH, { brief: null }));
    expect(none.state).toBe('not_chosen');
    expect(none.line).toBe('Vastu is off for now. You can turn it on at any time.');
    const off = vastuSectionView(vastuPlan(ALL_MATCH, { brief: { vastu: false } }));
    expect(off.state).toBe('off');
    expect(off.line).toBe(VASTU_MODE_OFF_TEXT);
    expect(VASTU_MODE_OFF_TEXT).toBe('Not evaluated: you chose not to use Vastu.');
  });

  it('error: an evaluation that throws gives the error words, never a throw', () => {
    const v = vastuSectionView(vastuPlan(ALL_MATCH), {
      evaluate: () => {
        throw new Error('boom');
      },
    });
    expect(v.state).toBe('error');
    expect(v.line).toBe('Vastu check could not run. Your design is unchanged. Try again.');
  });

  it('ready: one card per active rule with tradition, source and edition', () => {
    const v = vastuSectionView(vastuPlan(ALL_MATCH));
    expect(v.state).toBe('ready');
    expect(v.label).toBe('Matches selected preferences');
    // BF-195: the three defaults, then the option A rules the plan can be read for (here the
    // kitchen away from the north-east and south-west); the rest are Not evaluated.
    expect(v.cards.map((c) => c.rule_id)).toEqual([
      ...DEFAULT_VASTU_RULES.map((r) => r.id),
      'VR-ROOM-06',
    ]);
    expect(v.not_evaluated.length).toBe(26);
    for (const c of v.cards) {
      expect(c.status_word).toBe('Matches');
      expect(c.tradition).toBe('Tradition used: Popular practice from dated guides');
      expect(c.sources.length).toBeGreaterThan(0);
      for (const s of c.sources) expect(s).toMatch(/^Source: .+, .+$/);
      expect(c.element_ids).toHaveLength(1);
      expect(c.zone).not.toBeNull();
    }
    const kitchen = v.cards[0]!;
    expect(kitchen.title).toBe('Kitchen in the south-east or north-west');
    // Older texts that differ are notes on the card (D-BF-1952).
    expect(kitchen.notes[0]).toMatch(/^Some older texts place the kitchen in the north/);
    expect(kitchen.found).toBe(
      'Your kitchen is mostly in the south-east. All of it is in the south-east or north-west.',
    );
  });

  it('each status word: matches, partly, does not match', () => {
    const v = vastuSectionView(
      vastuPlan([
        room('Kitchen', 'kitchen', 'n'),
        { name: 'Master bedroom', type: 'master_bedroom', x: 1_500, y: 6_000, w: 3_000, h: 3_000 },
        room('Pooja', 'pooja', 'ne'),
      ]),
    );
    expect(Object.fromEntries(v.cards.map((c) => [c.rule_id, c.status_word]))).toMatchObject({
      'VR-ROOM-05': 'Does not match',
      'VR-ROOM-02': 'Partly matches',
      'VR-ROOM-07': 'Matches',
    });
  });

  it('no direction: every card is Not evaluated with the BF-191 words', () => {
    const v = vastuSectionView(vastuPlan(ALL_MATCH, { facing: null }));
    expect(v.no_direction).toBe(true);
    expect(v.cards).toEqual([]);
    expect(v.not_evaluated).toHaveLength(30);
    for (const c of v.not_evaluated) {
      expect(c.status_word).toBe('Not evaluated');
      // BF-195: advice-only rules keep their own words.
      if (c.found !== VASTU_CUSTOM_TEXT) expect(c.found).toBe(VASTU_NO_DIRECTION_TEXT);
    }
  });

  it('north from the requirements: a user north is used; the facing is marked assumed', () => {
    const plan = vastuPlan(ALL_MATCH, { facing: null });
    const user = vastuSectionView(plan, {
      requirements: req({ vastu_mode: 'follow', north: { bearing_deg: 0, source: 'user' } }),
    });
    expect(user.no_direction).toBe(false);
    expect(user.assumed).toBe(false);
    const assumed = vastuSectionView(vastuPlan(ALL_MATCH, { facing: 'north' }));
    expect(assumed.assumed).toBe(true);
    expect(VASTU_VIEW_COPY.assumed_north).toBe(
      'We have taken north from your front direction. Set north on the compass for a more exact check.',
    );
  });

  it('the alternative from a BF-192 conflict shows as text', () => {
    const v = vastuSectionView(vastuPlan([room('Kitchen', 'kitchen', 'nw')]), {
      conflicts: [
        {
          rule_id: 'VR-ROOM-05',
          wanted: 'kitchen in the south-east',
          kept: 'kitchen in the north-west',
          reason_code: 'size_loss',
          reason_text: 'x',
          text: 'x',
          alternatives: [
            {
              label: 'Move the kitchen to the south-east',
              cost: 'the living room gets 8 sq ft smaller',
            },
          ],
        },
      ],
    });
    expect(v.cards.find((c) => c.rule_id === 'VR-ROOM-05')!.alternative).toBe(
      'Move the kitchen to the south-east: the living room gets 8 sq ft smaller.',
    );
  });
});

describe('the main checks pill does not count Vastu (D-BF-1932)', () => {
  it('separateVastu drops Vastu findings and the Vastu not checked item', () => {
    const plan = vastuPlan([room('Kitchen', 'kitchen', 'nw')]);
    const findings = validatePlan(plan);
    expect(findings.some((f) => f.rule_id.startsWith('PL-VASTU'))).toBe(true);
    const joined = checksView(plan, findings);
    const apart = checksView(plan, findings, { separateVastu: true });
    expect(apart.cards.some((c) => /VASTU|^VR-/.test(c.finding.rule_id))).toBe(false);
    expect(apart.counts.looks_good).toBeLessThan(joined.counts.looks_good);
    const noFacing = { ...plan, facing: null };
    expect(
      checksView(noFacing, validatePlan(noFacing), { separateVastu: true }).not_checked.some(
        (n) => n.key === 'vastu',
      ),
    ).toBe(false);
  });
});

describe('settings rows and proposed rules', () => {
  it('a switch narrows the preferences; proposed rules are separate and listed', () => {
    const rows = vastuSettingRows({ vastu_mode: 'follow' });
    expect(rows.map((r) => r.on)).toEqual([true, true, true]);
    const next = toggleVastuPreference({ vastu_mode: 'follow' }, 'VR-ROOM-02', false);
    expect(next).toEqual(['VR-ROOM-05', 'VR-ROOM-07']);
    expect(
      vastuSettingRows({ vastu_mode: 'follow', vastu_preferences: next }).map((r) => r.on),
    ).toEqual([true, false, true]);
    const proposed = proposedVastuRows();
    expect(proposed.length).toBeGreaterThan(0);
    expect(proposed.some((p) => DEFAULT_VASTU_RULES.some((d) => d.id === p.rule_id))).toBe(false);
  });
});

describe('north words and typed degrees', () => {
  it('says the bearing in words and validates typed degrees', () => {
    expect(northBearingWords(30)).toBe(
      'North is about 30 degrees to the right of the top of your drawing.',
    );
    expect(northBearingWords(330)).toBe(
      'North is about 30 degrees to the left of the top of your drawing.',
    );
    expect(northBearingWords(0)).toBe('North is at the top of your drawing.');
    expect(northAnnouncement(30)).toBe('North at 30 degrees');
    expect(parseBearing('30')).toBe(30);
    expect(parseBearing('359.5')).toBe(359.5);
    expect(parseBearing('360')).toBeNull();
    expect(parseBearing('-5')).toBeNull();
    expect(parseBearing('north')).toBeNull();
    expect(shareWords(1, ['se'])).toBe('All of it is in the south-east.');
    expect(shareWords(0.4, ['se'])).toBe('About 40% of it is in the south-east.');
  });
});

describe('zone lines and refusals', () => {
  it('lists rooms with their zone in words ("Kitchen, south-east")', () => {
    const v = vastuSectionView(vastuPlan(ALL_MATCH));
    expect(vastuRoomZoneLines(v.report).map((l) => l.text)).toEqual([
      'Kitchen, south-east',
      'Master bedroom, south-west',
      'Pooja, north-east',
    ]);
    expect(vastuRoomZoneLines(null)).toEqual([]);
  });

  it('a question about Vastu outcomes is recognised; a normal sentence is not', () => {
    expect(isVastuOutcomeQuestion('Will Vastu bring us wealth?')).toBe(true);
    expect(isVastuOutcomeQuestion('Does this vastu guarantee good health')).toBe(true);
    expect(isVastuOutcomeQuestion('3BHK house as per vastu')).toBe(false);
    expect(isVastuOutcomeQuestion('I want good health')).toBe(false);
  });
});

describe('words (requirement 15)', () => {
  it('every section string passes the Vastu guard and has no "Tatva AI"', () => {
    const views = [
      vastuSectionView(vastuPlan(ALL_MATCH)),
      vastuSectionView(vastuPlan(ALL_MATCH, { facing: null })),
      vastuSectionView(vastuPlan([room('Kitchen', 'kitchen', 'nw')])),
      vastuSectionView(vastuPlan(ALL_MATCH, { brief: null })),
      vastuSectionView(vastuPlan(ALL_MATCH, { brief: { vastu: false } })),
    ];
    const all = [
      ...views.flatMap(vastuViewStrings),
      ...Object.values(VASTU_VIEW_COPY),
      ...proposedVastuRows().map((p) => p.text),
      northBearingWords(45),
    ];
    for (const s of all) {
      expect(vastuWordingOk(s), s).toBe(true);
      expect(/\bAI\b/.test(s), s).toBe(false);
    }
  });
});

describe('set_vastu (D-BF-1935)', () => {
  it('switches Vastu and writes preferences on the brief; needs a brief; rejects unknown ids', () => {
    const plan = vastuPlan(ALL_MATCH, { brief: { vastu: false } });
    const on = applyPlanCommand(plan, { type: 'set_vastu', vastu: true, vastu_mode: 'follow' });
    expect(on.brief!.vastu).toBe(true);
    const prefs = applyPlanCommand(on, {
      type: 'set_vastu',
      vastu_preferences: ['VR-ROOM-05'],
    });
    expect(prefs.brief!.vastu_preferences).toEqual(['VR-ROOM-05']);
    // BF-195 (D-BF-1953): the choice narrows the three defaults; the option A rules stay.
    const ids = vastuSectionView(prefs).cards.map((c) => c.rule_id);
    expect(ids).toContain('VR-ROOM-05');
    expect(ids).not.toContain('VR-ROOM-02');
    expect(ids).not.toContain('VR-ROOM-07');
    expect(() =>
      applyPlanCommand(plan, { type: 'set_vastu', vastu_preferences: ['nope'] }),
    ).toThrow();
    expect(() =>
      applyPlanCommand(vastuPlan(ALL_MATCH, { brief: null }), { type: 'set_vastu', vastu: true }),
    ).toThrow();
  });
});
