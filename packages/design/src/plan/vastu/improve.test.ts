import type { Lock, PlanScene } from '@tatva/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyPlanCommands } from '../commands';
import { runDesign, startDesignHistory, undoDesign } from '../design-history';
import { engineFindings, isHardFinding } from '../hard-checks';
import { vastuWordingOk } from '../india/vastu';
import { checkLocks, lockFromRef } from '../locks';
import { checkToolStep, planToolStep, VastuSearchError } from '../tool-step';
import { validatePlan } from '../validate';
import { FOLLOW_NORTH, MISPLACED, room4, vastuHome } from './__fixtures__/edit-plans';
import { evaluateVastu } from './evaluate';
import {
  improveVastu,
  type ImproveVastuResult,
  VASTU_EDIT_COPY,
  VASTU_EDIT_OPTION,
  VASTU_IMPROVE_BUDGET_MS,
  VASTU_IMPROVE_MAX_CANDIDATES,
  vastuExplanation,
  vastuLine,
  vastuMatchScore,
  vastuRoomLine,
} from './improve';
import { VASTU_NO_DIRECTION_TEXT } from './words';

// A still clock, so the time budget never runs out under a busy test run; the budget has its own
// tests below, with a clock that jumps.
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const idOf = (plan: PlanScene, name: string) => plan.rooms.find((r) => r.name === name)!.id;
const status = (plan: PlanScene, ruleId: string) =>
  evaluateVastu(plan, FOLLOW_NORTH).results.find((r) => r.rule_id === ruleId)!.status;

function proposal(r: ImproveVastuResult) {
  if (r.kind !== 'proposal') throw new Error(`expected a proposal, got ${JSON.stringify(r)}`);
  return r;
}

const lockOn = (plan: PlanScene, name: string, id = 'lock-1'): Lock => {
  const made = lockFromRef(plan, { id: idOf(plan, name) }, 'keep it', {
    id,
    created_at: '2026-11-16T00:00:00.000Z',
    size_only: false,
  });
  if (!made.ok) throw new Error('lock');
  return made.lock;
};

/** Each default rule with one home where only its room is out of place and a room of the same
 * size sits in the recommended corner. */
const ONE_RULE = [
  {
    rule: 'VR-ROOM-05',
    room: 'Kitchen',
    rooms: [
      // BF-195: the kitchen in the north (the north-west now matches); a study in the south-east,
      // so the swap changes no other rule.
      room4('Kitchen', 'kitchen', 'n'),
      room4('Master bedroom', 'master_bedroom', 'sw'),
      room4('Pooja', 'pooja', 'ne'),
      room4('Bedroom 2', 'study', 'se'),
      room4('Living', 'living', 'centre'),
    ],
  },
  {
    rule: 'VR-ROOM-02',
    room: 'Master bedroom',
    rooms: [
      room4('Kitchen', 'kitchen', 'se'),
      room4('Master bedroom', 'master_bedroom', 'w'),
      room4('Pooja', 'pooja', 'ne'),
      room4('Bedroom 2', 'bedroom', 'sw'),
      room4('Living', 'living', 'centre'),
    ],
  },
  {
    rule: 'VR-ROOM-07',
    room: 'Pooja',
    rooms: [
      room4('Kitchen', 'kitchen', 'se'),
      room4('Master bedroom', 'master_bedroom', 'sw'),
      room4('Pooja', 'pooja', 'n'),
      room4('Study', 'study', 'ne'),
      // BF-195: the living room in the east (VR-ROOM-01 matches), so only the pooja room is out.
      room4('Living', 'living', 'e'),
    ],
  },
] as const;

describe('BF-194 improveVastu', () => {
  it.each(ONE_RULE)('$rule: one passing change, through the validation order', (c) => {
    const plan = vastuHome([...c.rooms]);
    expect(status(plan, c.rule)).toBe('does_not_match');
    const r = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }));
    const best = r.choices[0]!;
    expect(best.call.name).toBe('swap_rooms');
    expect(best.rooms).toContain(idOf(plan, c.room));
    expect(status(best.after, c.rule)).toBe('matches');
    expect(best.gain).toBeGreaterThan(0);
    expect(best.rule_changes.map((x) => x.rule_id)).toEqual([c.rule]);
    expect(best.vastu_line).toBe(vastuLine(r.before.label, best.report.label));
    // The same commands pass `checkToolStep` on their own (locks, geometry, hard checks).
    expect(checkToolStep(best.call, plan, '').ok).toBe(true);
    for (const s of [
      best.moves,
      best.vastu_line,
      ...best.tradeoffs,
      ...best.rule_changes.map((x) => x.text),
    ])
      expect(vastuWordingOk(s), s).toBe(true);
  });

  it('ranks by Vastu gain, offers up to two others, and picks another with `choice`', () => {
    const plan = vastuHome();
    const r = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }));
    expect(r.choices.length).toBeGreaterThanOrEqual(2);
    expect(r.choices.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < r.choices.length; i++)
      expect(r.choices[i - 1]!.gain).toBeGreaterThanOrEqual(r.choices[i]!.gain);
    // The master bedroom and pooja swap fixes two rules at once: it comes first.
    expect(r.choices[0]!.rule_changes.map((x) => x.rule_id).sort()).toEqual([
      'VR-ROOM-02',
      'VR-ROOM-07',
    ]);
    expect(r.choices[0]!.vastu_line).toBe('Vastu: Mostly aligned, was Some considerations.');
    const second = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan', choice: 2 }));
    expect(second.index).toBe(1);
    expect(second.choices[1]!.commands).toEqual(r.choices[1]!.commands);
    // A choice past the end shows the last one.
    const far = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan', choice: 3 }));
    expect(far.index).toBe(far.choices.length - 1);
  });

  it('is repeatable: the same plan and settings give the same choices', () => {
    const plan = vastuHome();
    const a = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }));
    const b = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }));
    expect(b.choices.map((c) => c.commands)).toEqual(a.choices.map((c) => c.commands));
  });

  it('room scope improves only that room', () => {
    const plan = vastuHome();
    const kitchen = idOf(plan, 'Kitchen');
    const r = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: { type: 'kitchen' } }));
    for (const c of r.choices) {
      expect(c.rooms).toContain(kitchen);
      // BF-195: the swap may also settle an option A rule (a bedroom out of the south-east).
      expect(c.rule_changes.map((x) => x.rule_id)).toContain('VR-ROOM-05');
      expect(
        c.rule_changes.every((x) => x.rule_id === 'VR-ROOM-05' || x.rule_id === 'VR-ROOM-15'),
      ).toBe(true);
    }
    const study = improveVastu(plan, FOLLOW_NORTH, { scope: { type: 'study' } });
    expect(study.kind).toBe('no_help');
    if (study.kind === 'no_help')
      expect(study.text).toBe('None of the Vastu preferences you chose is about the study.');
  });

  it('a room that fits more than one room asks, never guesses', () => {
    const r = improveVastu(vastuHome(), FOLLOW_NORTH, { scope: { type: 'bedroom' } });
    expect(r.kind).toBe('question');
    if (r.kind === 'question') expect(r.options.length).toBeGreaterThan(1);
  });

  it('never moves or swaps a room the person keeps, and breaks no lock', () => {
    const plan = vastuHome();
    const lock = lockOn(plan, 'Master bedroom');
    const r = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }, { locks: [lock] }));
    for (const c of r.choices) {
      expect(c.rooms).not.toContain(lock.room_id);
      expect(checkLocks(plan, c.after, [lock])).toEqual([]);
    }
  });

  it('no change helps: the section 8 words, then one reason per preference', () => {
    const plan = vastuHome([...ONE_RULE[2].rooms]);
    const lock = lockOn(plan, 'Pooja');
    const r = improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }, { locks: [lock] });
    expect(r.kind).toBe('no_help');
    if (r.kind !== 'no_help') return;
    expect(r.text).toBe(
      'I could not find a change that improves Vastu without breaking a building check or one of your locks.',
    );
    expect(r.reasons).toEqual(['Pooja room in the north-east: you asked to keep the pooja.']);
    for (const s of [r.text, ...r.reasons]) expect(vastuWordingOk(s), s).toBe(true);
  });

  it('already matching: says so and changes nothing', () => {
    const plan = vastuHome([
      room4('Kitchen', 'kitchen', 'se'),
      room4('Master bedroom', 'master_bedroom', 'sw'),
      room4('Pooja', 'pooja', 'ne'),
    ]);
    const r = improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' });
    expect(r).toEqual({ kind: 'no_help', text: VASTU_EDIT_COPY.already, reasons: [], tried: 0 });
  });

  it('Vastu off asks to turn it on (never silently)', () => {
    for (const mode of ['off', 'unknown'] as const) {
      const r = improveVastu(vastuHome(), { vastu_mode: mode, facing: 'north' }, { scope: 'plan' });
      expect(r).toEqual({
        kind: 'question',
        reason: 'mode_off',
        text: 'You chose not to use Vastu for this design. Turn it on?',
        options: [
          { id: VASTU_EDIT_OPTION.turn_on, label: 'Turn on Vastu' },
          { id: VASTU_EDIT_OPTION.not_now, label: 'Not now' },
        ],
      });
    }
  });

  it('no direction asks with BF-191 words and the compass, never a guess', () => {
    const plan = vastuHome(MISPLACED, { facing: null });
    const r = improveVastu(plan, { vastu_mode: 'follow' }, { scope: 'plan' });
    expect(r).toEqual({
      kind: 'question',
      reason: 'no_direction',
      text: VASTU_NO_DIRECTION_TEXT,
      options: [
        { id: VASTU_EDIT_OPTION.set_front, label: 'Set the front direction' },
        { id: VASTU_EDIT_OPTION.show_compass, label: 'Show me on a compass' },
      ],
    });
  });

  it('keeps every length the person gave or that was measured on site', () => {
    // Every wall's length was given by the person: a re-slice would move one, a swap does not.
    let plan = vastuHome();
    plan = applyPlanCommands(plan, [
      { type: 'set_wall_source', ids: plan.walls.map((w) => w.id), source: 'user' },
    ]);
    const r = improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' });
    if (r.kind !== 'proposal') return expect(r.kind).toBe('no_help');
    for (const c of r.choices) {
      const step = checkToolStep(c.call, plan, '', { confirm_measured: false });
      expect(step.ok).toBe(true);
      if (step.ok) expect(step.proposal?.measured_lengths ?? []).toEqual([]);
    }
  });

  it('adds no Important issue and never lowers the Vastu match', () => {
    const plan = vastuHome();
    const r = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }));
    const key = (f: { rule_id: string; element_ids: string[] }) =>
      `${f.rule_id}|${[...f.element_ids].sort().join(',')}`;
    const had = new Set(
      [...validatePlan(plan), ...engineFindings(plan)].filter(isHardFinding).map(key),
    );
    for (const c of r.choices) {
      const added = [...validatePlan(c.after), ...engineFindings(c.after)]
        .filter(isHardFinding)
        .filter((f) => !had.has(key(f)));
      expect(added).toEqual([]);
      expect(vastuMatchScore(c.report.results)).toBeGreaterThan(vastuMatchScore(r.before.results));
    }
  });

  it('undo round trip: Apply is one step and Undo gives the plan back', () => {
    const plan = vastuHome();
    const copy = structuredClone(plan);
    const best = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' })).choices[0]!;
    expect(plan).toEqual(copy); // the search never changes the plan
    const run = runDesign(startDesignHistory(plan), { commands: best.commands, lock_changes: [] });
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.history.past).toHaveLength(1);
    expect(undoDesign(run.history).present.plan).toBe(plan);
  });

  it('stays inside its limits: at most 50 candidates and the time budget', () => {
    expect(VASTU_IMPROVE_MAX_CANDIDATES).toBe(50);
    expect(VASTU_IMPROVE_BUDGET_MS).toBe(300);
    const plan = vastuHome();
    const r = proposal(improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }));
    expect(r.tried).toBeLessThanOrEqual(VASTU_IMPROVE_MAX_CANDIDATES);
    // A clock that jumps past the budget stops the search with the error words.
    let t = 0;
    const slow = improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }, { now: () => (t += 200) });
    expect(slow).toEqual({ kind: 'error', reason: 'budget', text: VASTU_EDIT_COPY.error });
    // The measurement (real clock, generous budget): the nine-room home's search time. The
    // record notes it; the bar here is loose so a busy machine does not fail the run.
    vi.restoreAllMocks();
    const timed = proposal(
      improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }, { budget_ms: 60_000 }),
    );
    expect(timed.elapsed_ms).toBeLessThan(5_000);
    // A cap of one candidate still returns a valid answer.
    const one = improveVastu(plan, FOLLOW_NORTH, { scope: 'plan' }, { max_candidates: 1 });
    expect(['proposal', 'no_help']).toContain(one.kind);
  });

  it('unknown lock ids in `keep` are refused', () => {
    const r = improveVastu(vastuHome(), FOLLOW_NORTH, { scope: 'plan', keep: ['lock-9'] });
    expect(r.kind).toBe('error');
  });
});

describe('BF-194 improve_vastu through the tool step', () => {
  const said = 'make this more Vastu friendly';
  const call = { name: 'improve_vastu' as const, args: { scope: 'plan' as const, quote: said } };

  it('previews Vastu before and after, each changed rule, and trade-offs', () => {
    const plan = vastuHome();
    const step = checkToolStep(call, plan, said, { vastu: FOLLOW_NORTH });
    expect(step.ok).toBe(true);
    if (!step.ok) return;
    expect(step.vastu?.index).toBe(1);
    expect(step.vastu?.count).toBeGreaterThan(1);
    const p = step.proposal!;
    expect(p.lines[0]).toBe('Vastu: Mostly aligned, was Some considerations.');
    expect(p.lines).toContain('Pooja room: Matches, was Does not match.');
    expect(p.summary).toBe(step.vastu!.choice.moves);
    expect(p.apply_blocked).toBeUndefined();
  });

  it('quotes must be the person’s words; questions and no-help come back without commands', () => {
    const plan = vastuHome();
    expect(planToolStep(call, plan, 'something else', { vastu: FOLLOW_NORTH }).ok).toBe(false);
    const off = planToolStep(call, plan, said, { vastu: { vastu_mode: 'off' } });
    expect(off.ok).toBe(false);
    if (!off.ok) {
      expect(off.reason_kind).toBe('ambiguous');
      expect(off.question?.text).toBe(VASTU_EDIT_COPY.mode_off);
    }
    const kept = vastuHome([...ONE_RULE[2].rooms]);
    const none = planToolStep(call, kept, said, {
      vastu: FOLLOW_NORTH,
      locks: [lockOn(kept, 'Pooja')],
    });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.detail.split('\n')[0]).toBe(VASTU_EDIT_COPY.no_help);
  });

  it('without settings it reads the plan’s brief', () => {
    const step = planToolStep(call, vastuHome(), said);
    expect(step.ok).toBe(true);
  });

  it('the time budget throws a VastuSearchError, so the plan stays unchanged', () => {
    const plan = vastuHome();
    let t = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (t += 1_000));
    expect(() => planToolStep(call, plan, said, { vastu: FOLLOW_NORTH })).toThrow(VastuSearchError);
  });
});

describe('BF-194 explanations', () => {
  it('a room check answers from the rule table and changes nothing', () => {
    const plan = vastuHome();
    const e = vastuExplanation(plan, FOLLOW_NORTH, idOf(plan, 'Master bedroom'));
    expect(e.text.startsWith("From Tatva's rule table:")).toBe(true);
    expect(e.text).toContain('Master bedroom: Does not match.');
    expect(e.sources).toEqual(['VR-ROOM-02']);
    expect(vastuWordingOk(e.text)).toBe(true);
  });

  it('the certainty answer never says yes', () => {
    const plan = vastuHome([
      room4('Kitchen', 'kitchen', 'se'),
      room4('Master bedroom', 'master_bedroom', 'sw'),
      room4('Pooja', 'pooja', 'ne'),
    ]);
    const e = vastuExplanation(plan, FOLLOW_NORTH, null, true);
    expect(e.text.startsWith(VASTU_EDIT_COPY.certainty)).toBe(true);
    expect(e.text).toContain('Plan: Strongly aligned with your preferences.');
    expect(e.text).not.toMatch(/\byes\b|100%/i);
    expect(vastuWordingOk(e.text)).toBe(true);
  });

  it('the selected-room line, only when Vastu is on and a preference reads the room', () => {
    const plan = vastuHome();
    expect(vastuRoomLine(plan, idOf(plan, 'Kitchen'), FOLLOW_NORTH)).toBe(
      'Vastu: Does not match. Your kitchen is not in the south-east or the north-west, which guides recommend.',
    );
    expect(vastuRoomLine(plan, idOf(plan, 'Study'), FOLLOW_NORTH)).toBeNull();
    expect(vastuRoomLine(plan, idOf(plan, 'Kitchen'), { vastu_mode: 'off' })).toBeNull();
  });

  it('every fixed string passes the Vastu word guard and none says Tatva AI', () => {
    for (const s of Object.values(VASTU_EDIT_COPY)) {
      expect(vastuWordingOk(s), s).toBe(true);
      expect(s).not.toMatch(/\bAI\b/);
    }
  });
});
