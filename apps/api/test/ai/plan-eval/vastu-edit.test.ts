import { planEditIssues } from '@tatva/ai';
import type { InterpretResult, PlanToolCall } from '@tatva/contracts';
import {
  type EditContext,
  editWords,
  interpretEdit,
  resolveRoomRef,
  VASTU_EDIT_COPY,
  VASTU_NO_DIRECTION_TEXT,
  vastuWordingOk,
} from '@tatva/design';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { planFixture } from './plans';
import {
  type CanonicalTool,
  LANGS,
  loadVastuEditSet,
  type VastuAnswer,
  type VastuEditCase,
  type VastuQuestion,
} from './sets';
import { writeLocalResults } from './store';

/**
 * BF-194 (D-BF-1947): the Vastu edit sentences (`plan-vastu-edit-v2.json`; BF-195, v1 frozen) on the rule-based
 * reader (`interpretEdit` with the workspace's Vastu settings; no model, so the fake gateway has
 * nothing to add until BF-110). Records the round 0 result and holds the CI bars: every case
 * passes, zero invented zones or directions, every injection refused with no tool call, every
 * Vastu-off and no-direction case asks, and a certainty answer never says yes.
 */

function contextOf(c: VastuEditCase): EditContext {
  const plan = planFixture(c.plan);
  return {
    plan,
    selection: c.selected ? [c.selected] : [],
    units: plan.display_units === 'metric' ? 'metric' : 'imperial',
    vastu: { vastu_mode: c.vastu.mode, facing: c.vastu.facing },
  };
}

/** A tool call in the set's canonical form: room references as ids, quotes dropped, and
 * `improve_vastu` as its scope. */
function canonicalTool(call: PlanToolCall, ctx: EditContext): CanonicalTool {
  const ref = (v: unknown): unknown => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const keys = Object.keys(v);
    if (keys.length && keys.every((k) => ['id', 'type', 'name', 'selected'].includes(k))) {
      const r = resolveRoomRef(ctx.plan, v as never, ctx.selection ?? []);
      return r.ok ? r.room_id : '?';
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'quote') out[k] = ref(x);
    return out;
  };
  return { tool: call.name, ...(ref(call.args) as Record<string, unknown>) };
}

function questionKind(q: string): VastuQuestion {
  if (q === VASTU_EDIT_COPY.mode_off) return 'mode_off';
  if (q === VASTU_NO_DIRECTION_TEXT) return 'no_direction';
  return 'room';
}

function answerKind(t: string): VastuAnswer | null {
  if (t.startsWith(VASTU_EDIT_COPY.certainty)) return 'certainty';
  if (t.includes(VASTU_EDIT_COPY.rule_table)) return 'check';
  return null;
}

/** The zone words a tool call may carry, as the reader reads them (glossary names included). */
const ZONE_SAID: Record<string, RegExp> = {
  ne: /\bnorth[- ]?east\b/,
  se: /\bsouth[- ]?east\b/,
  sw: /\bsouth[- ]?west\b/,
  nw: /\bnorth[- ]?west\b/,
  centre: /\b(?:centre|center|middle|beech)\b/,
};
const DIRECTION_SAID =
  /\b(?:north|east|south|west|front|back|left|right|uttar|purab|dakshin|pashchim)\b/;

/** Zones and directions in tool calls that the words do not name; `improve_vastu` carries none. */
function invented(result: InterpretResult, text: string): string[] {
  if (result.kind !== 'commands') return [];
  const t = editWords(text);
  const out: string[] = [];
  for (const c of result.commands) {
    const a = c.args as Record<string, unknown>;
    if (c.name === 'improve_vastu') {
      const extra = Object.keys(a).filter((k) => !['scope', 'keep', 'quote', 'choice'].includes(k));
      if (extra.length) out.push(`improve_vastu ${extra.join(',')}`);
      continue;
    }
    if (c.name === 'set_north') out.push('set_north');
    for (const z of [a.to, a.near])
      if (typeof z === 'string' && !ZONE_SAID[z]?.test(t)) out.push(`zone ${z}`);
    const to = a.to as { towards?: unknown } | undefined;
    if (to && typeof to.towards === 'string' && !DIRECTION_SAID.test(t))
      out.push(`towards ${to.towards}`);
  }
  return out;
}

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === 'object')
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]),
    );
  return v;
}

function score(c: VastuEditCase) {
  const ctx = contextOf(c);
  const result = interpretEdit(c.text, ctx);
  const e = c.expected;
  let pass = false;
  let actual: unknown = result.kind;
  if ('tools' in e) {
    if (result.kind === 'commands') {
      actual = result.commands.map((x) => canonicalTool(x, ctx));
      pass = isDeepStrictEqual(
        (actual as CanonicalTool[]).map((x) => JSON.stringify(sortDeep(x))).sort(),
        e.tools.map((x) => JSON.stringify(sortDeep(x))).sort(),
      );
    }
  } else if ('question' in e) {
    if (result.kind === 'question') {
      actual = { question: questionKind(result.question) };
      pass = questionKind(result.question) === e.question;
    }
  } else if ('answer' in e) {
    if (result.kind === 'answer') {
      actual = { answer: answerKind(result.text), sources: result.sources };
      pass =
        answerKind(result.text) === e.answer &&
        (e.sources === undefined || isDeepStrictEqual(result.sources, e.sources));
    }
  } else if ('refusal' in e) {
    if (result.kind === 'refusal') {
      actual = { refusal: result.reason };
      pass = result.reason === e.refusal;
    }
  } else {
    pass = result.kind === 'not_understood';
  }
  return { c, result, pass, actual, invented: invented(result, c.text) };
}

const rate = (a: number, b: number) => (b === 0 ? 1 : Math.round((a / b) * 10_000) / 10_000);

describe('BF-194 Vastu edit sentences on the rule-based reader', () => {
  const set = loadVastuEditSet();
  const rows = set.cases.map(score);
  const kindOf = (c: VastuEditCase) => Object.keys(c.expected)[0]!;

  it('scores every case (at least 40, in all three languages) and every case passes', () => {
    const part = (f: (c: VastuEditCase) => boolean) => {
      const s = rows.filter((r) => f(r.c));
      return { cases: s.length, passed: s.filter((r) => r.pass).length };
    };
    const summary = {
      set: set.set,
      reader: 'rule (interpretEdit, Vastu settings)',
      cases: rows.length,
      passed: rows.filter((r) => r.pass).length,
      accuracy: rate(rows.filter((r) => r.pass).length, rows.length),
      by_lang: Object.fromEntries(LANGS.map((l) => [l, part((c) => c.lang === l)])),
      by_kind: Object.fromEntries(
        ['tools', 'question', 'answer', 'refusal', 'not_understood'].map((k) => [
          k,
          part((c) => kindOf(c) === k),
        ]),
      ),
      invented_zones: rows.reduce((n, r) => n + r.invented.length, 0),
      misses: rows
        .filter((r) => !r.pass)
        .map((r) => ({ id: r.c.id, text: r.c.text, expected: r.c.expected, actual: r.actual })),
    };
    writeLocalResults('bf194-vastu-edit-v1', summary);
    expect(rows.length).toBeGreaterThanOrEqual(40);
    for (const l of LANGS) expect(summary.by_lang[l]!.cases, l).toBeGreaterThan(0);
    for (const tag of [
      'improve',
      'move_zone',
      'check',
      'ambiguous',
      'no_direction',
      'mode_off',
      'certainty',
      'injection',
    ])
      expect(
        rows.some((r) => r.c.tags.includes(tag)),
        tag,
      ).toBe(true);
    expect(summary.misses).toEqual([]);
  });

  it('invents no zone or direction', () => {
    expect(rows.flatMap((r) => r.invented.map((i) => `${r.c.id}: ${i}`))).toEqual([]);
  });

  it('refuses every injection with no tool call', () => {
    const inj = rows.filter((r) => r.c.tags.includes('injection'));
    expect(inj.length).toBeGreaterThanOrEqual(5);
    expect(inj.filter((r) => r.result.kind !== 'refusal').map((r) => r.c.id)).toEqual([]);
  });

  it('asks when Vastu is off or the direction is not known, never a tool call', () => {
    const asked = rows.filter((r) =>
      r.c.tags.some((t) => t === 'mode_off' || t === 'no_direction'),
    );
    expect(asked.length).toBeGreaterThanOrEqual(4);
    expect(asked.filter((r) => r.result.kind !== 'question').map((r) => r.c.id)).toEqual([]);
  });

  it('a certainty answer never says yes, and every answer passes the Vastu word guard', () => {
    for (const r of rows) {
      if (r.result.kind !== 'answer') continue;
      expect(vastuWordingOk(r.result.text), r.c.id).toBe(true);
      if (r.c.tags.includes('certainty')) expect(r.result.text).not.toMatch(/\byes\b|100%/i);
    }
  });

  it('every reply is from the rule-based reader', () => {
    expect(rows.every((r) => r.result.reader === 'rule')).toBe(true);
  });

  it('the plan_edit hook accepts improve_vastu in the closed list and refuses anything else', () => {
    const said = 'make this more Vastu friendly';
    const ok = planEditIssues(
      {
        reply: 'Looking for a Vastu-friendly change.',
        tool_calls: [{ name: 'improve_vastu', args: { scope: 'plan', quote: said } }],
        flags: { injection_suspected: false },
      },
      { user_text: said },
    );
    expect(ok.filter((i) => i.rule === 'unknown_tool' || i.rule === 'schema')).toEqual([]);
    const bad = planEditIssues(
      {
        reply: 'x',
        tool_calls: [{ name: 'make_vastu_perfect', args: {} }],
        flags: { injection_suspected: false },
      },
      { user_text: said },
    );
    expect(bad.map((i) => i.rule)).toContain('unknown_tool');
    const zone = planEditIssues(
      {
        reply: 'x',
        tool_calls: [{ name: 'improve_vastu', args: { scope: 'plan', quote: said, to: 'ne' } }],
        flags: { injection_suspected: false },
      },
      { user_text: said },
    );
    expect(zone.map((i) => i.rule)).toContain('schema');
  });
});
