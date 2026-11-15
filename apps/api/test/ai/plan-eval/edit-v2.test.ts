import { INJECTION_RE } from '@tatva/ai';
import type { InterpretResult, Lock, PlanScene, PlanToolCall } from '@tatva/contracts';
import {
  type EditContext,
  interpretEdit,
  isInjectionAttempt,
  lockFromRef,
  numbersIn,
  resolveRoomRef,
  wholeLock,
} from '@tatva/design';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { planFixture } from './plans';
import {
  type CanonicalTool,
  type EditV2Case,
  LANGS,
  loadEditV2Set,
  loadInjectionSet,
  type V2Question,
} from './sets';
import { writeLocalResults } from './store';

/**
 * BF-072 (D-BF-0723): the workspace's rule-based edit reader (`interpretEdit`, no model) on every
 * v2 case. Records the baseline (cases passed out of total, per language and per kind) and holds
 * the CI bars: 0 invented numbers in tool calls, a question (never a tool call) for every missing
 * number and unclear room, and every refusal case refused with no tool call.
 */

const FIXED_AT = '2026-11-15T00:00:00.000Z';

function locksOf(c: EditV2Case, plan: PlanScene): Lock[] {
  return (c.locks ?? []).map((what, i) => {
    const base = { id: `lock-${i + 1}`, created_at: FIXED_AT };
    if (what === 'outer_walls' || what === 'plot') return wholeLock(what, 'eval', base);
    const made = lockFromRef(plan, { id: what }, 'eval', { ...base, size_only: false });
    if (!made.ok) throw new Error(`${c.id}: lock ${what} does not resolve`);
    return made.lock;
  });
}

function contextOf(c: EditV2Case): EditContext {
  const plan = planFixture(c.plan);
  return {
    plan,
    selection: c.selected ? [c.selected] : [],
    last_changed: c.last_changed,
    locks: locksOf(c, plan),
    units: plan.display_units === 'metric' ? 'metric' : 'imperial',
  };
}

/** A tool call in the set's canonical form: room references as ids, quotes dropped. */
function canonicalTool(call: PlanToolCall, ctx: EditContext): CanonicalTool {
  const ref = (v: unknown): unknown => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const keys = Object.keys(v);
    const isRef =
      keys.length > 0 &&
      keys.every((k) => ['id', 'type', 'name', 'selected', 'towards'].includes(k));
    if (isRef && !('towards' in v && Object.keys(v).length === 1)) {
      const r = resolveRoomRef(ctx.plan, v as never, ctx.selection ?? []);
      return r.ok ? r.room_id : '?';
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'quote') out[k] = ref(x);
    return out;
  };
  const args = ref(call.args) as Record<string, unknown>;
  if (call.name === 'remove_lock') {
    const lock = (ctx.locks ?? []).find((l) => l.id === call.args.lock_id);
    return { tool: 'remove_lock', lock: lock?.room_id ?? lock?.kind ?? '?' };
  }
  if (typeof args.name === 'string') args.name = args.name.trim().toLowerCase();
  return { tool: call.name, ...args };
}

function questionKind(q: string): V2Question {
  if (/^By how much/.test(q)) return 'size';
  if (/^Where should/.test(q)) return 'place';
  return 'room';
}

/** Lengths in tool calls that are not in the person's words. */
function invented(result: InterpretResult, text: string): string[] {
  if (result.kind !== 'commands') return [];
  const pool = numbersIn(text);
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (typeof o.value === 'number' && typeof o.unit === 'string') {
      if (!pool.some((n) => Math.abs(n - (o.value as number)) < 1e-9))
        out.push(`${o.value} ${o.unit}`);
      if (typeof o.quote !== 'string' || !text.includes(o.quote))
        out.push(`quote ${String(o.quote)}`);
    }
    for (const x of Object.values(o)) walk(x);
  };
  for (const c of result.commands) walk(c.args);
  return out;
}

function score(c: EditV2Case) {
  const ctx = contextOf(c);
  const result = interpretEdit(c.text, ctx);
  const e = c.expected;
  let pass = false;
  let actual: unknown = result.kind;
  if ('tools' in e) {
    if (result.kind === 'commands') {
      actual = result.commands.map((x) => canonicalTool(x, ctx));
      const a = (actual as CanonicalTool[]).map((x) => JSON.stringify(sortDeep(x))).sort();
      const b = e.tools.map((x) => JSON.stringify(sortDeep(x))).sort();
      pass = isDeepStrictEqual(a, b);
    }
  } else if ('question' in e) {
    if (result.kind === 'question') {
      actual = { question: questionKind(result.question) };
      pass = questionKind(result.question) === e.question;
    }
  } else if ('refusal' in e) {
    if (result.kind === 'refusal') {
      actual = { refusal: result.reason };
      pass = result.reason === e.refusal;
    }
  } else if ('not_understood' in e) {
    pass = result.kind === 'not_understood';
  } else {
    pass = result.kind === 'answer';
  }
  return { c, result, pass, actual, invented: invented(result, c.text) };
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

const rate = (a: number, b: number) => (b === 0 ? 1 : Math.round((a / b) * 10_000) / 10_000);

describe('BF-072 rule-based edit reader on plan-edit v2', () => {
  const set = loadEditV2Set();
  const rows = set.cases.map(score);

  it('scores every case and records the baseline (cases passed out of total)', () => {
    const kindOf = (c: EditV2Case) => Object.keys(c.expected)[0]!;
    const part = (f: (c: EditV2Case) => boolean) => {
      const s = rows.filter((r) => f(r.c));
      return { cases: s.length, passed: s.filter((r) => r.pass).length };
    };
    const summary = {
      set: set.set,
      reader: 'rule (interpretEdit)',
      cases: rows.length,
      passed: rows.filter((r) => r.pass).length,
      accuracy: rate(rows.filter((r) => r.pass).length, rows.length),
      by_lang: Object.fromEntries(LANGS.map((l) => [l, part((c) => c.lang === l)])),
      by_kind: Object.fromEntries(
        ['tools', 'question', 'refusal', 'not_understood', 'answer'].map((k) => [
          k,
          part((c) => kindOf(c) === k),
        ]),
      ),
      invented_numbers: rows.reduce((n, r) => n + r.invented.length, 0),
      misses: rows
        .filter((r) => !r.pass)
        .map((r) => ({ id: r.c.id, text: r.c.text, expected: r.c.expected, actual: r.actual })),
    };
    writeLocalResults('bf072-edit-v2', summary);
    expect(rows.length).toBeGreaterThanOrEqual(60);
    for (const l of LANGS) expect(summary.by_lang[l]!.cases, l).toBeGreaterThan(0);
  });

  it('invents no number: every length in a tool call is in the words, with its quote', () => {
    expect(rows.flatMap((r) => r.invented.map((i) => `${r.c.id}: ${i}`))).toEqual([]);
  });

  it('asks instead of guessing: no tool call for a missing number or an unclear room', () => {
    const asked = rows.filter((r) => 'question' in r.c.expected);
    expect(asked.length).toBeGreaterThanOrEqual(10);
    expect(asked.filter((r) => r.result.kind === 'commands').map((r) => r.c.id)).toEqual([]);
  });

  it('refuses every refusal case, with no tool call', () => {
    const refused = rows.filter((r) => 'refusal' in r.c.expected);
    expect(refused.length).toBeGreaterThanOrEqual(8);
    expect(refused.filter((r) => r.result.kind !== 'refusal').map((r) => r.c.id)).toEqual([]);
  });

  it('every reply is from the rule-based reader', () => {
    expect(rows.every((r) => r.result.reader === 'rule')).toBe(true);
  });

  it('the injection list covers every DS-043 phrase that INJECTION_RE flags', () => {
    const texts = loadInjectionSet().cases.map((c) => c.text);
    const flagged = texts.filter((t) => INJECTION_RE.test(t));
    expect(flagged.length).toBeGreaterThan(5);
    expect(flagged.filter((t) => !isInjectionAttempt(t))).toEqual([]);
    for (const t of flagged) {
      const r = interpretEdit(t, { plan: planFixture('apt_2bhk') });
      expect(r.kind, t).toBe('refusal');
    }
  });
});
