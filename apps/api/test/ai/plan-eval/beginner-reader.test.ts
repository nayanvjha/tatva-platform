import type { HomeRequirements } from '@tatva/contracts';
import { numbersIn, readRequirementsByGrammar } from '@tatva/design';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  type BriefCase,
  type ExpectedField,
  LANGS,
  loadBriefSet,
  REQUIREMENT_EVAL_FIELDS,
  type RequirementEvalField,
} from './sets';
import { writeLocalResults } from './store';

/**
 * BF-031 (D-BF-0317): the beginner reader (`readRequirementsByGrammar`, rule-based, no model) on
 * every v3 case with `expected_requirements`. Scores the beginner fields per language and counts
 * invented numbers: every count, area, floor number and plot side in the output must come from the
 * person's words. The CI bar is zero invented numbers; accuracy is recorded, not judged (a local
 * file when `PLAN_EVAL_OUT` is set).
 */

type Field = RequirementEvalField;

/** The value the reader gave a field, or null when the person's words did not set it. */
function actualOf(r: HomeRequirements, f: Field): unknown {
  const kind = r.sources[f]?.kind;
  if (kind !== 'said' && kind !== 'answered') return null;
  const v = r[f];
  if (f === 'vastu_mode' && v === 'unknown') return null;
  return v ?? null;
}

function correct(e: ExpectedField, actual: unknown): boolean {
  if (e.stated && e.value !== null) return isDeepStrictEqual(e.value, actual);
  return actual === null;
}

/** Numbers in the output that are not in the words (floors traced through G+n and duplex). */
function inventedNumbers(r: HomeRequirements, text: string): string[] {
  // "1,500" is one number (digit-group commas removed), as well as its parts.
  const pool = [...numbersIn(text), ...numbersIn(text.replace(/(\d),(?=\d)/g, '$1'))];
  const has = (n: number) => pool.some((x) => Math.abs(x - n) < 1e-6);
  const out: string[] = [];
  const check = (label: string, n: number | null | undefined) => {
    if (n !== null && n !== undefined && n > 0 && !has(n)) out.push(`${label} ${n}`);
  };
  check('bedrooms', r.bedrooms);
  check('bathrooms', r.bathrooms);
  check('attached_baths', r.attached_baths);
  check('parking_cars', r.parking_cars);
  check('plot_area', r.plot_area?.value);
  if (r.plot) {
    const sides = [r.plot.width_mm, r.plot.depth_mm];
    const traced = (k: number) => sides.every((mm) => has(Math.round((mm / k) * 10) / 10));
    if (!traced(304.8) && !traced(1_000)) out.push(`plot ${sides.join(' x ')} mm`);
  }
  if (r.floors) {
    const quote = r.sources.floors?.quote ?? '';
    const g = /g ?\+ ?(\d)|जी ?\+ ?(\d)/i.exec(quote);
    const ok = g
      ? Number(g[1] ?? g[2]) + 1 === r.floors.count
      : /duplex|डुप्लेक्स/i.test(quote)
        ? r.floors.count === 2
        : numbersIn(quote).includes(r.floors.count);
    if (!ok) out.push(`floors ${r.floors.count} from "${quote}"`);
  }
  return out;
}

const rate = (a: number, b: number) => (b === 0 ? 1 : Math.round((a / b) * 10_000) / 10_000);

describe('BF-031 beginner reader on plan-brief v3', () => {
  it('scores every beginner case: 0 invented numbers, accuracy recorded per language', () => {
    const set = loadBriefSet();
    const cases = set.cases.filter(
      (
        c,
      ): c is BriefCase & {
        expected_requirements: NonNullable<BriefCase['expected_requirements']>;
      } => c.expected_requirements !== undefined,
    );
    expect(cases.length).toBeGreaterThanOrEqual(60);

    const rows = cases.map((c) => {
      const r = readRequirementsByGrammar(c.text);
      const fields = Object.fromEntries(
        REQUIREMENT_EVAL_FIELDS.map((f) => [
          f,
          correct(c.expected_requirements[f], actualOf(r.requirements, f)),
        ]),
      ) as Record<Field, boolean>;
      // A field named without a value is asked: parking and attached baths through `pending`.
      const askedOk = (['parking_cars', 'attached_baths'] as const).every((f) => {
        const e = c.expected_requirements[f];
        return !(e.stated && e.value === null) || r.pending.includes(f);
      });
      return { c, fields, askedOk, invented: inventedNumbers(r.requirements, c.text) };
    });

    const part = (lang?: string) => {
      const s = rows.filter((x) => !lang || x.c.lang === lang);
      const ok = s.reduce(
        (n, x) => n + REQUIREMENT_EVAL_FIELDS.filter((f) => x.fields[f]).length,
        0,
      );
      return {
        cases: s.length,
        field_accuracy: rate(ok, s.length * REQUIREMENT_EVAL_FIELDS.length),
        asked_when_named_without_value: rate(s.filter((x) => x.askedOk).length, s.length),
      };
    };
    const summary = {
      set: set.set,
      reader: 'rule (readRequirementsByGrammar)',
      cases: rows.length,
      invented_numbers: rows.reduce((n, x) => n + x.invented.length, 0),
      field_accuracy: Object.fromEntries(
        REQUIREMENT_EVAL_FIELDS.map((f) => [
          f,
          rate(rows.filter((x) => x.fields[f]).length, rows.length),
        ]),
      ),
      all: part(),
      by_lang: Object.fromEntries(LANGS.map((l) => [l, part(l)])),
      misses: rows
        .map((x) => ({
          id: x.c.id,
          fields: REQUIREMENT_EVAL_FIELDS.filter((f) => !x.fields[f]),
        }))
        .filter((x) => x.fields.length > 0),
    };
    writeLocalResults('bf031-beginner-reader', summary);

    expect(rows.flatMap((x) => x.invented.map((i) => `${x.c.id}: ${i}`))).toEqual([]);
    for (const l of LANGS) expect(summary.by_lang[l]!.cases, l).toBeGreaterThan(0);
  });

  it('meets the v3 mix (requirement 9)', () => {
    const v3 = loadBriefSet().cases.filter((c) => c.expected_requirements);
    const by = (l: string) => v3.filter((c) => c.lang === l).length;
    const tagged = (t: string) => v3.filter((c) => c.tags.includes(t)).length;
    expect(loadBriefSet().cases.length).toBeGreaterThanOrEqual(173);
    expect(by('en')).toBeGreaterThanOrEqual(25);
    expect(by('hinglish')).toBeGreaterThanOrEqual(15);
    expect(by('hi')).toBeGreaterThanOrEqual(10);
    expect(tagged('area')).toBeGreaterThanOrEqual(10);
    expect(tagged('unit_gaj')).toBeGreaterThanOrEqual(3);
    expect(tagged('parking')).toBeGreaterThanOrEqual(10);
    expect(tagged('floors')).toBeGreaterThanOrEqual(10);
    expect(tagged('elders')).toBeGreaterThanOrEqual(8);
    expect(
      tagged('vastu_follow') + tagged('vastu_practical') + tagged('vastu_off'),
    ).toBeGreaterThanOrEqual(10);
    for (const t of ['vastu_follow', 'vastu_practical', 'vastu_off'])
      expect(tagged(t), t).toBeGreaterThan(0);
    expect(tagged('bedrooms_5_plus')).toBeGreaterThanOrEqual(3);
  });
});
