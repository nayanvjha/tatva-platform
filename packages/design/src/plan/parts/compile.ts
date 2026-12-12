import type {
  ExecutorLimits,
  GeometryCapabilities,
  GeometryJobInput,
  PartCheckFinding,
  PartFamily,
  PartSpecPart,
  PlanScene,
} from '@tatva/contracts';
import {
  DEFAULT_EXECUTOR_LIMITS,
  GeometryJobInput as GeometryJobInputSchema,
  PartSpec,
  PartSpecParams,
  PlanCabinetRun,
  PROFILE_OP_KINDS,
  partBoxMm,
  partSpecUnionMm,
} from '@tatva/contracts';
import { checkCabinets } from '../../modules/checks';
import { PLAN_FURNITURE_BOX_HEX } from '../export-plan-gltf';
import { finishById } from '../finishes';
import { emitManifold } from './backends/manifold';
import { emitTsBox } from './backends/ts-box';
import { moduleSolidParts } from './cabinet';
import { cabinetRunGeometry, type CounterCutoutTemplate } from './cabinet-geometry';
import { wardrobeRunGeometry } from './wardrobe-geometry';
import { buildPartSpec, generatorFor } from './commands';
import { MANIFOLD_CAPABILITIES } from './executors/manifold-version';
import { PartSpecError, finding } from './errors';
import { partDisplayName } from './name-map';

/**
 * AHS-P02.3: the deterministic part compiler (doc 19 section 3). One piece and its local frame in,
 * one `GeometryJobInput` out: program text for the chosen back end, the name map, the promised
 * box of every part (frame L, integer mm) and the limits. Same input, same bytes.
 *
 * A user error never throws: the result carries findings (PS rule ids, or the cabinet rule that
 * refused) and no job. Only a programmer error throws (for example a string instead of an input).
 * Claude never writes program text: the input is a family with params, a part spec, or a cabinet
 * module of a run, each checked here.
 */
export type CompileBackEnd = 'manifold' | 'ts-box';

export type CompileInput =
  | { kind: 'family'; family: PartFamily; params: unknown }
  | { kind: 'spec'; spec: unknown }
  | { kind: 'cabinet'; scene: PlanScene; run_id: string; module_id: string }
  /**
   * AHS-P04.2: a whole cabinet run in its run frame, with the visual items unless `visual` is
   * false (`cabinetRunGeometry`). The `cabinet` input above is unchanged.
   */
  | {
      kind: 'cabinet_run';
      scene: PlanScene;
      run_id: string;
      visual?: boolean;
      cutouts?: readonly CounterCutoutTemplate[];
    }
  /**
   * AHS-P04.3: a whole wardrobe run (W3.04) in its run frame (`wardrobeRunGeometry`): the inside
   * placed by fitting and sliding shutters on two lines, plus rails and inner drawer boxes unless
   * `visual` is false. A kitchen run is refused.
   */
  | { kind: 'wardrobe_run'; scene: PlanScene; run_id: string; visual?: boolean };

export interface CompileOptions {
  limits?: ExecutorLimits;
  want?: { png: boolean; step: boolean };
  /**
   * AHS-P09.4: the profile ops the executor builds. Absent: the back end's own executor
   * (`MANIFOLD_CAPABILITIES` for `manifold`; none for `ts-box`, which draws boxes only).
   */
  capabilities?: Pick<GeometryCapabilities, 'sweep' | 'loft' | 'revolve'>;
}

const TS_BOX_PROFILE_OPS = { sweep: false, loft: false, revolve: false } as const;

/** The words a part's name carries when a profile op is drawn as its box (AHS-P09.4). */
export const PROFILE_NOT_SHOWN = 'profile not shown';

export interface CompileResult {
  job: GeometryJobInput | null;
  findings: PartCheckFinding[];
}

/** Cabinet rules that make a module's geometry wrong, so the compiler refuses on them. */
const CABINET_BLOCKING = new Set(['CAB-03', 'CAB-06']);

/**
 * Common stock board thicknesses (mm). A Tatva assumption (no maker's sheet read; D-RM-07), used
 * only for the PS-10 warning.
 */
export const STOCK_BOARD_MM: readonly number[] = [3, 4, 6, 9, 12, 15, 16, 18, 19, 25];

const errorsIn = (f: readonly PartCheckFinding[]) => f.some((x) => x.severity === 'error');
const ruleOf = (m: string) => /^(PS-\d\d)/.exec(m)?.[1] ?? 'PS-01';

/** The parts a compile input stands for, or the findings that refuse it. */
function partsOf(input: CompileInput): {
  parts: PartSpecPart[] | null;
  findings: PartCheckFinding[];
  family?: PartFamily;
} {
  switch (input.kind) {
    case 'family': {
      const params = PartSpecParams.safeParse(input.params);
      if (!params.success)
        return {
          parts: null,
          findings: params.error.issues.map((i) => finding(ruleOf(i.message), i.message)),
        };
      try {
        const { spec, warnings } = buildPartSpec(input.family, params.data);
        return { parts: spec.parts, findings: warnings, family: input.family };
      } catch (e) {
        if (e instanceof PartSpecError)
          return {
            parts: null,
            findings: e.findings.length ? [...e.findings] : [finding(e.rule, e.message)],
          };
        throw e;
      }
    }
    case 'spec': {
      const parsed = PartSpec.safeParse(input.spec);
      if (!parsed.success)
        return {
          parts: null,
          findings: parsed.error.issues.map((i) => finding(ruleOf(i.message), i.message)),
        };
      return { parts: parsed.data.parts, findings: [], family: parsed.data.family };
    }
    case 'cabinet':
    case 'cabinet_run':
    case 'wardrobe_run': {
      const raw = (input.scene.cabinet_runs ?? []).find((r) => r.id === input.run_id);
      if (!raw)
        return { parts: null, findings: [finding('PS-01', 'the cabinet run is not in this plan')] };
      const run = PlanCabinetRun.safeParse(raw);
      if (!run.success)
        return {
          parts: null,
          findings: run.error.issues.map((i) =>
            finding('PS-01', `cabinet run: ${i.path.join('.')} ${i.message}`),
          ),
        };
      const blocking = checkCabinets(input.scene).findings.filter(
        (f) =>
          f.severity === 'error' &&
          CABINET_BLOCKING.has(f.rule_id) &&
          f.element_ids.includes(run.data.id),
      );
      if (blocking.length)
        return { parts: null, findings: blocking.map((f) => finding(f.rule_id, f.message)) };
      if (input.kind === 'wardrobe_run') {
        const g = wardrobeRunGeometry(run.data, { visual: input.visual });
        return { parts: g.parts, findings: g.findings };
      }
      if (input.kind === 'cabinet_run') {
        const g = cabinetRunGeometry(run.data, { visual: input.visual, cutouts: input.cutouts });
        return { parts: g.parts, findings: g.findings };
      }
      const placed = moduleSolidParts(run.data, input.module_id);
      if (!placed.parts) return { parts: null, findings: [finding('PS-01', placed.reason)] };
      return { parts: placed.parts, findings: [] };
    }
    default:
      throw new TypeError('compilePart needs a family, a part spec or a cabinet module');
  }
}

/** Layer 1 rules the compiler owns (doc 20 section 2): PS-06 to PS-10. */
function checkParts(
  parts: readonly PartSpecPart[],
  colours: Map<string, string>,
): PartCheckFinding[] {
  const f: PartCheckFinding[] = [];
  const env = partSpecUnionMm(parts);
  for (const p of parts) {
    // Solid extent in the part's own frame, before arrays (for PS-06 and PS-07).
    let solid: { min: number[]; max: number[] } | null = null;
    for (const op of p.ops) {
      if (op.op === 'box') solid = { min: [0, 0, 0], max: [...op.size] };
      if (op.op === 'cut_box' && solid) {
        for (let a = 0; a < 3; a++) {
          const lo = op.at[a]!;
          const hi = op.at[a]! + op.size[a]!;
          // A cut face exactly on a solid face leaves a zero-thickness skin: overshoot it by 1 mm or more.
          if (lo === solid.min[a] || hi === solid.max[a])
            f.push(
              finding(
                'PS-06',
                `a cut on ${p.id} ends exactly on a face; overshoot it by at least 1 mm`,
                'error',
                p.id,
              ),
            );
        }
      }
      if (op.op === 'bevel' && solid) {
        const [sx, sy, sz] = [0, 1, 2].map((a) => solid!.max[a]! - solid!.min[a]!) as [
          number,
          number,
          number,
        ];
        const limit = op.edges === 'vertical' ? Math.min(sx, sy) : Math.min(sx, sy, sz);
        if (2 * op.r >= limit)
          f.push(
            finding(
              'PS-07',
              `the bevel radius ${op.r} mm on ${p.id} is not under half of ${limit} mm`,
              'error',
              p.id,
            ),
          );
      }
      if (op.op === 'array') {
        const b = partBoxMm(p);
        if (!b || !env || b.max.some((v, i) => v > env.max[i]!))
          f.push(finding('PS-08', `the array on ${p.id} runs outside the piece`, 'error', p.id));
      }
    }
    if (p.finish_id !== null && !finishById(p.finish_id))
      f.push(
        finding(
          'PS-09',
          `the finish of ${p.id} has no swatch colour; it is drawn in the default`,
          'warning',
          p.id,
        ),
      );
    colours.set(p.id, finishById(p.finish_id)?.hex ?? PLAN_FURNITURE_BOX_HEX);
    if (p.board_mm !== null && !STOCK_BOARD_MM.includes(p.board_mm))
      f.push(
        finding(
          'PS-10',
          `${p.board_mm} mm on ${p.id} is not a common stock board`,
          'warning',
          p.id,
        ),
      );
  }
  return f;
}

/**
 * AHS-P09.4 (PS-16): each profile op the executor lacks. Refused (an error, nothing built) unless
 * the family marks its profiles decorative (`FamilyGenerator.profileFallback`), when the op is
 * drawn as its box and the part's name says "profile not shown" (a warning).
 */
function profileGate(
  parts: readonly PartSpecPart[],
  caps: Pick<GeometryCapabilities, 'sweep' | 'loft' | 'revolve'>,
  family: PartFamily | undefined,
): { findings: PartCheckFinding[]; boxOnly: Set<string>; notShown: Set<string> } {
  const findings: PartCheckFinding[] = [];
  const boxOnly = new Set<string>();
  const notShown = new Set<string>();
  const fallback = family ? generatorFor(family).profileFallback === 'bbox' : false;
  for (const p of parts)
    for (const op of p.ops) {
      const kind = PROFILE_OP_KINDS.find((k) => k === op.op);
      if (!kind || caps[kind]) continue;
      if (fallback) {
        boxOnly.add(kind);
        notShown.add(p.id);
        findings.push(
          finding(
            'PS-16',
            `the executor does not support ${kind}; ${p.id} is drawn as its box (${PROFILE_NOT_SHOWN})`,
            'warning',
            p.id,
          ),
        );
      } else
        findings.push(
          finding('PS-16', `the executor does not support ${kind} (${p.id})`, 'error', p.id),
        );
    }
  return { findings, boxOnly, notShown };
}

export function compilePart(
  input: CompileInput,
  backEnd: CompileBackEnd,
  opts: CompileOptions = {},
): CompileResult {
  if (typeof input !== 'object' || input === null || !('kind' in input))
    throw new TypeError('compilePart needs a family, a part spec or a cabinet module');
  const { parts, findings, family } = partsOf(input);
  if (!parts || errorsIn(findings)) return { job: null, findings };
  const colours = new Map<string, string>();
  findings.push(...checkParts(parts, colours));
  const caps =
    opts.capabilities ?? (backEnd === 'manifold' ? MANIFOLD_CAPABILITIES : TS_BOX_PROFILE_OPS);
  const gate = profileGate(parts, caps, family);
  findings.push(...gate.findings);
  if (errorsIn(findings)) return { job: null, findings };

  const order = parts.map((p) => p.id);
  const expected: GeometryJobInput['expected'] = {};
  const names: GeometryJobInput['name_map'] = {};
  for (const p of parts) {
    const b = partBoxMm(p)!;
    expected[p.id] = [b.min, b.max];
    names[p.id] = gate.notShown.has(p.id)
      ? `${partDisplayName(p.id)} (${PROFILE_NOT_SHOWN})`
      : partDisplayName(p.id);
  }
  const program =
    backEnd === 'manifold'
      ? emitManifold(parts, (p) => colours.get(p.id)!, findings, gate.boxOnly)
      : emitTsBox(expected, order);
  const job = GeometryJobInputSchema.parse({
    program,
    name_map: names,
    expected,
    limits: opts.limits ?? DEFAULT_EXECUTOR_LIMITS,
    want: opts.want ?? { png: false, step: false },
  });
  return { job, findings };
}
