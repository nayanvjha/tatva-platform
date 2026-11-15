import type { Facing, PlanBrief, PlanScene, PlanSite } from '@tatva/contracts';
import { generateHome } from '../generate-home';
import { canonicalJson, hash32 } from '../generate-v2/rng';
import { vastuReading } from '../generate-v2/vastu-score';
import { isHardFinding, engineFindings } from '../hard-checks';
import { DEFAULT_BRIEF } from '../language';
import { rectSite } from '../site';
import { checkBriefOnSite } from '../site-checks';
import { validatePlan } from '../validate';
import type { GenerationVastuMode } from '../vastu/mode';
import type { VastuEngineVersion } from '../vastu/types';
import { withRoads } from './fixtures';

/**
 * BF-192: the Vastu group of the plan benchmark (`15-TESTING-STRATEGY.md` section 2): every
 * orientation with follow, where practical and off, on two synthetic homes. Sizes and setbacks are
 * made up for the test (Tatva assumptions). The pass rule is zero hard findings on every option;
 * the mean Vastu match and mean score per mode are reported, not targets.
 */

export interface VastuFixture {
  id: string;
  description: string;
  facing: Facing;
  mode: GenerationVastuMode;
  brief: PlanBrief;
  site: PlanSite | null;
}

const FACINGS: readonly Facing[] = ['north', 'east', 'south', 'west'];
const MODES: readonly GenerationVastuMode[] = ['follow', 'practical', 'off'];
/** The road edge of a rectangle for each facing (edges 0 top, 1 right, 2 bottom, 3 left). */
const EDGE: Record<Facing, number> = { north: 0, east: 1, south: 2, west: 3 };

const modeBrief = (b: PlanBrief, mode: GenerationVastuMode): PlanBrief => ({
  ...b,
  vastu: mode !== 'off',
  ...(mode === 'practical' ? { vastu_mode: 'practical' as const } : {}),
});

export function vastuFixtures(): VastuFixture[] {
  const out: VastuFixture[] = [];
  for (const facing of FACINGS)
    for (const mode of MODES) {
      out.push({
        id: `vg-nosite-3bhk-${facing}-${mode}`,
        description: `3BHK with pooja and utility, 12 m by 15 m, facing ${facing}, Vastu ${mode}`,
        facing,
        mode,
        brief: modeBrief(
          {
            ...DEFAULT_BRIEF,
            bedrooms: 3,
            bathrooms: 2,
            plot_width_mm: 12_000,
            plot_depth_mm: 15_000,
            extras: ['pooja', 'utility'],
            priorities: [],
            facing,
          },
          mode,
        ),
        site: null,
      });
      const site = withRoads(
        rectSite(12_192, 18_288, 'user'),
        [[EDGE[facing], 9_000]],
        EDGE[facing],
      );
      let b = modeBrief(
        {
          ...DEFAULT_BRIEF,
          home: 'independent_house',
          bedrooms: 3,
          bathrooms: 3,
          extras: ['pooja'],
          priorities: [],
          facing,
          plot_width_mm: 12_192,
          plot_depth_mm: 18_288,
        },
        mode,
      );
      const c = checkBriefOnSite(b, site);
      if (c.ok && c.outer)
        b = { ...b, plot_width_mm: c.outer.width_mm, plot_depth_mm: c.outer.depth_mm };
      out.push({
        id: `vg-site-40x60-${facing}-${mode}`,
        description: `3BHK, 3 baths, pooja on a 40 x 60 ft plot (12.2 m by 18.3 m) with a road on the ${facing}, Vastu ${mode}`,
        facing,
        mode,
        brief: b,
        site,
      });
    }
  return out;
}

export interface VastuGroupRow {
  fixture_id: string;
  facing: Facing;
  mode: GenerationVastuMode;
  engine: VastuEngineVersion;
  options: number;
  hard_findings: number;
  /** Mean of the options' Vastu component (null when off or nothing was evaluated). */
  vastu_match_mean: number | null;
  score_mean: number | null;
  /** Mean of the options' score without the Vastu component (the brief's own goals). */
  main_score_mean: number | null;
  conflicts: number;
  output_hash: string;
}

export interface VastuGroupModeSummary {
  mode: GenerationVastuMode;
  engine: VastuEngineVersion;
  fixtures: number;
  options: number;
  hard_findings: number;
  /** Mean over every option of the Vastu match read on the finished plan (off read as follow
   * would read it, so the modes compare on the same scale). */
  vastu_match_mean: number | null;
  score_mean: number | null;
  main_score_mean: number | null;
}

export interface VastuGroupReport {
  rows: VastuGroupRow[];
  summary: VastuGroupModeSummary[];
  pass: boolean;
}

export interface VastuGroupOptions {
  engines?: readonly VastuEngineVersion[];
  /** Tuning only: other mode weights (D-BF-1921). */
  weights?: Partial<Record<'follow' | 'practical', number>>;
  only?: readonly string[];
}

const mean = (xs: readonly number[]) =>
  xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null;

/** The Vastu match of an off option, read as follow would read it (for the comparison only). */
function offMatch(scene: PlanScene, engine: VastuEngineVersion): number | null {
  return vastuReading({ ...scene, brief: { ...scene.brief!, vastu: true } }, { engine }).value;
}

export function runVastuGroup(opts: VastuGroupOptions = {}): VastuGroupReport {
  const engines = opts.engines ?? ['v1', 'v2'];
  const rows: VastuGroupRow[] = [];
  const matches = new Map<string, number[]>();
  const scores = new Map<string, number[]>();
  const mains = new Map<string, number[]>();
  for (const engine of engines)
    for (const f of vastuFixtures()) {
      if (opts.only && !opts.only.includes(f.id)) continue;
      const r = generateHome(f.brief, f.site, {
        vastuEngine: engine,
        ...(opts.weights ? { vastuWeights: opts.weights } : {}),
      });
      const key = `${engine}:${f.mode}`;
      if (!r.ok) {
        rows.push({
          fixture_id: f.id,
          facing: f.facing,
          mode: f.mode,
          engine,
          options: 0,
          hard_findings: 0,
          vastu_match_mean: null,
          score_mean: null,
          main_score_mean: null,
          conflicts: 0,
          output_hash: hash32(canonicalJson({ refused: true })).toString(16),
        });
        continue;
      }
      let hard = 0;
      const m: number[] = [];
      const sc: number[] = [];
      const ms: number[] = [];
      let conflicts = 0;
      for (const o of r.options) {
        hard += [...validatePlan(o.scene), ...engineFindings(o.scene)].filter(isHardFinding).length;
        const v =
          f.mode === 'off'
            ? offMatch(o.scene, engine)
            : (o.components.find((c) => c.key === 'vastu')?.value ?? null);
        if (v !== null) m.push(v);
        if (o.score !== null) sc.push(o.score);
        const main = o.components.filter((c) => c.key !== 'vastu');
        const w = main.reduce((a, c) => a + c.weight, 0);
        if (w > 0) ms.push(main.reduce((a, c) => a + c.value * c.weight, 0) / w);
        conflicts += o.vastu_conflicts?.length ?? 0;
      }
      matches.set(key, [...(matches.get(key) ?? []), ...m]);
      scores.set(key, [...(scores.get(key) ?? []), ...sc]);
      mains.set(key, [...(mains.get(key) ?? []), ...ms]);
      rows.push({
        fixture_id: f.id,
        facing: f.facing,
        mode: f.mode,
        engine,
        options: r.options.length,
        hard_findings: hard,
        vastu_match_mean: mean(m),
        score_mean: mean(sc),
        main_score_mean: mean(ms),
        conflicts,
        output_hash: hash32(
          canonicalJson(
            r.options.map((o) => [
              o.scene.walls,
              o.scene.rooms,
              o.score,
              o.vastu,
              o.vastu_conflicts ?? null,
              o.vastu_summary ?? null,
            ]),
          ),
        ).toString(16),
      });
    }
  const summary: VastuGroupModeSummary[] = [];
  for (const engine of engines)
    for (const mode of MODES) {
      const rs = rows.filter((x) => x.engine === engine && x.mode === mode);
      if (!rs.length) continue;
      summary.push({
        mode,
        engine,
        fixtures: rs.length,
        options: rs.reduce((s, x) => s + x.options, 0),
        hard_findings: rs.reduce((s, x) => s + x.hard_findings, 0),
        vastu_match_mean: mean(matches.get(`${engine}:${mode}`) ?? []),
        score_mean: mean(scores.get(`${engine}:${mode}`) ?? []),
        main_score_mean: mean(mains.get(`${engine}:${mode}`) ?? []),
      });
    }
  return { rows, summary, pass: rows.every((x) => x.hard_findings === 0) };
}

export function vastuGroupMarkdown(r: VastuGroupReport): string {
  const n = (v: number | null) => (v === null ? 'n/a' : String(v));
  return [
    '## Vastu group (BF-192)',
    '',
    'Every orientation with follow, where practical and off, on two synthetic homes, read by each Vastu engine. The pass rule is zero hard findings on every option. The Vastu match is the share of active preferences met, weighted by priority, with Partly matches at half credit; off options are read as follow would read them, for comparison only.',
    '',
    `Pass (zero hard findings): ${r.pass ? 'yes' : 'no'}.`,
    '',
    '| Engine | Mode | Fixtures | Options | Hard findings | Mean Vastu match | Mean score | Mean main score (without Vastu) |',
    '|---|---|---|---|---|---|---|---|',
    ...r.summary.map(
      (s) =>
        `| ${s.engine} | ${s.mode} | ${s.fixtures} | ${s.options} | ${s.hard_findings} | ${n(s.vastu_match_mean)} | ${n(s.score_mean)} | ${n(s.main_score_mean)} |`,
    ),
    '',
    '| Fixture | Engine | Options | Hard | Vastu match | Score | Conflicts |',
    '|---|---|---|---|---|---|---|',
    ...r.rows.map(
      (x) =>
        `| ${x.fixture_id} | ${x.engine} | ${x.options} | ${x.hard_findings} | ${n(x.vastu_match_mean)} | ${n(x.score_mean)} | ${x.conflicts} |`,
    ),
    '',
  ].join('\n');
}
