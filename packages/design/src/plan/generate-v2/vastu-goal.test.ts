import { type PlanBrief, PlanVastuConflict, PlanVastuScore } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { runPlanBenchmark, runVastuGroup } from '../benchmark';
import { generateHome } from '../generate-home';
import { DEFAULT_BRIEF } from '../language';
import { vastuWordingOk } from '../india';
import {
  generationVastuMode,
  resolveVastuMode,
  VASTU_GOAL_WEIGHTS,
  VASTU_MODE_WHEN_SKIPPED,
  VASTU_SEED_SHARE,
} from '../vastu/mode';
import { VASTU_MODE_OFF_TEXT, VASTU_NO_DIRECTION_TEXT } from '../vastu/words';
import { scoreLayout } from './score';

/**
 * BF-192: Vastu as a goal in generation. Follow raises the Vastu match, practical sits between
 * follow and off (or equals one), off is byte-identical to the output before BF-192.
 */

const SLOW = { timeout: 600_000 };

/** v2 output hashes of fixtures with Vastu off, as committed on `main` 2d9b844 before BF-192
 * (`benchmark/reports/plan-v2.json`). */
const OFF_HASHES: Record<string, string> = {
  'r03-2bhk-default': 'a4890183',
  'r08-3bhk-default': '93370d63',
  's01-rect-top': 'f4576b8a',
  'l04-lshape-3bhk': '750ceabf',
  'c01-corner-2bhk': '2537f967',
};

const base: PlanBrief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  plot_width_mm: 12_000,
  plot_depth_mm: 15_000,
  extras: ['pooja', 'utility'],
  priorities: [],
};

describe('BF-192 modes and weights', () => {
  it('asserts the mode weights, the seed share and the SD-26 fallback', () => {
    expect(VASTU_GOAL_WEIGHTS).toEqual({ follow: 25, practical: 10 });
    expect(VASTU_SEED_SHARE).toBe(0.25);
    expect(VASTU_MODE_WHEN_SKIPPED).toBe('off');
    expect(resolveVastuMode('unknown')).toBe('off');
    expect(resolveVastuMode('practical')).toBe('practical');
    expect(generationVastuMode({ vastu: true })).toBe('follow');
    expect(generationVastuMode({ vastu: true, vastu_mode: 'practical' })).toBe('practical');
    expect(generationVastuMode({ vastu: false, vastu_mode: 'practical' })).toBe('off');
  });

  it('the Vastu component is 25 of 125 and absent means the score is unchanged', () => {
    const p = { rooms: [], target_mm2: 1, bathOf: new Map() } as never;
    const stats = {
      rooms: new Map(),
      shared: new Map(),
      entrance: new Map(),
      doors: [],
      passageArea: 0,
      deadEndsMm: [],
      relaxed: false,
    };
    const plain = scoreLayout(p, [], stats, false);
    const withV = scoreLayout(p, [], stats, false, {
      value: 0,
      weight: 25,
      label: 'Vastu preferences',
    });
    expect(withV.components.find((c) => c.key === 'vastu')!.weight).toBe(25);
    expect(withV.score).toBe(Math.round((plain.score * 100) / 125));
    expect(plain.components.some((c) => c.key === 'vastu')).toBe(false);
  });
});

describe('BF-192 Vastu goal on the Vastu fixtures', () => {
  it(
    'mean Vastu match: follow >= practical >= off, for each engine; no hard findings',
    () => {
      const r = runVastuGroup();
      expect(r.pass).toBe(true);
      for (const engine of ['v1', 'v2'] as const) {
        const m = (mode: string) =>
          r.summary.find((s) => s.engine === engine && s.mode === mode)!.vastu_match_mean ?? 0;
        expect(m('follow')).toBeGreaterThanOrEqual(m('practical'));
        expect(m('practical')).toBeGreaterThanOrEqual(m('off'));
        expect(m('follow')).toBeGreaterThan(m('off'));
        const opts = (mode: string) =>
          r.summary.find((s) => s.engine === engine && s.mode === mode)!.options;
        expect(opts('follow')).toBeGreaterThanOrEqual(opts('off'));
      }
    },
    SLOW,
  );

  it(
    'off is byte-identical to the output before BF-192 (pinned hashes)',
    () => {
      const r = runPlanBenchmark({ only: Object.keys(OFF_HASHES), repeat: false });
      for (const x of r.results)
        expect(x.v2.output_hash, x.fixture_id).toBe(OFF_HASHES[x.fixture_id]);
    },
    SLOW,
  );

  it(
    'every option carries a summary; conflicts pass the word guard; off says so',
    () => {
      for (const mode of ['follow', 'practical', 'off'] as const) {
        const brief: PlanBrief = {
          ...base,
          facing: 'north',
          vastu: mode !== 'off',
          ...(mode === 'practical' ? { vastu_mode: 'practical' as const } : {}),
        };
        const r = generateHome(brief, null, { strict: true });
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        for (const o of r.options) {
          expect(o.vastu_summary).toBeTruthy();
          if (mode === 'off') {
            expect(o.vastu_summary).toBe(VASTU_MODE_OFF_TEXT);
            expect(o.components.some((c) => c.key === 'vastu')).toBe(false);
            continue;
          }
          expect(o.components.find((c) => c.key === 'vastu')!.weight).toBe(
            VASTU_GOAL_WEIGHTS[mode],
          );
          expect(o.vastu?.mode).toBe(mode);
          // The option parses as the contract's strict Vastu score (no extra keys leak out).
          expect(PlanVastuScore.safeParse(o.vastu).success).toBe(true);
          expect(PlanVastuConflict.array().max(3).safeParse(o.vastu_conflicts).success).toBe(true);
          expect(o.vastu?.label).toBeTruthy();
          expect(vastuWordingOk(o.vastu_summary!)).toBe(true);
          expect(o.vastu_conflicts!.length).toBeLessThanOrEqual(3);
          for (const c of o.vastu_conflicts!) {
            expect(vastuWordingOk(c.text), c.text).toBe(true);
            for (const a of c.alternatives)
              expect(vastuWordingOk(`${a.label}: ${a.cost}`)).toBe(true);
            if (c.alternatives.length) expect(o.vastu?.label).toBe('Alternative suggested');
          }
        }
      }
    },
    SLOW,
  );

  it(
    'with no facing the summary is the no-direction text and no Vastu component is added',
    () => {
      const r = generateHome({ ...base, facing: null, vastu: true }, null, { strict: true });
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      for (const o of r.options) {
        expect(o.vastu_summary).toBe(VASTU_NO_DIRECTION_TEXT);
        expect(o.components.some((c) => c.key === 'vastu')).toBe(false);
      }
    },
    SLOW,
  );

  it(
    'the same requirements and seed give the same options, scores and conflicts',
    () => {
      const brief = { ...base, facing: 'east' as const, vastu: true };
      const a = JSON.stringify(generateHome(brief, null, { vastuEngine: 'v2' }));
      const b = JSON.stringify(generateHome(brief, null, { vastuEngine: 'v2' }));
      expect(a).toBe(b);
    },
    SLOW,
  );
});
