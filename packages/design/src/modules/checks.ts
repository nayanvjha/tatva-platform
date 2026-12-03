import type { CabinetRunView, PlanFinding, PlanScene } from '@tatva/contracts';
import { overlaps, type Point } from '../geometry';
import { analysePlan, type PlanAnalysis } from '../plan/analyse';
import { doorSweeps, furnitureFootprint, insideRoom, roomAt } from '../plan/furniture/clearance';
import { KITCHEN_FIGURES } from '../plan/india';
import { sourceLine } from '../plan/india/sources';
import { smallestModule } from './fill';
import { wardrobeFindings } from './wardrobe';
import { placeModules, runAxis, type PlacedModule } from './geometry';
import { CABINET_FIGURES, MODULE_LIBRARY, runKinds, widthAllowed } from './library';

/**
 * Scenario 2 W3.03: the checks run on every change, in the browser and on the server from this one
 * pure function. `error` findings block (the run stays `draft`); a run with none is `checked`.
 *
 * CAB-01 orphan run (its wall is gone or on another level): kept, never dropped.
 * CAB-02 a run shorter than the smallest library module.
 * CAB-03 the modules do not add up to the run length.
 * CAB-04 a width the library does not allow (a filler outside its limits).
 * CAB-05 a module kind not allowed on the run's tier.
 * CAB-06 the run runs past the end of its wall.
 * CAB-07 a module across a window (along the wall and in height: a wall unit under a window head,
 *        a tall unit across a window).
 * CAB-08 a floor module across a door or an open doorway on its wall.
 * CAB-09 a floor module in a door's swing.
 * CAB-10 a floor module clashing with furniture (SAT, 1 mm tolerance).
 * CAB-11 a module not inside a room (warning).
 * CAB-12 facing floor runs closer than the work aisle (warning, NKBA Guideline 6).
 * CAB-13 two runs on the same wall face and tier overlap.
 * CAB-14 a shelf span a professional should review (warning, "Needs professional review").
 * CAB-16 a floor run over the generic kitchen base unit piece it replaces (warning, once a run).
 */

const TOL = 1;

function finding(
  rule_id: string,
  severity: PlanFinding['severity'],
  message: string,
  element_ids: string[],
  source: string | null,
  basis: PlanFinding['basis'] = 'geometric',
): PlanFinding {
  return { rule_id, severity, basis, message, element_ids, source };
}

const label = (p: PlacedModule) =>
  `${MODULE_LIBRARY[p.module.kind].label.toLowerCase()} ${p.index + 1} (${p.module.width_mm} mm)`;

const mmText = (n: number) => `${Math.round(n).toLocaleString('en-IN')} mm`;

export interface CabinetCheck {
  runs: CabinetRunView[];
  findings: PlanFinding[];
}

/** Checks every cabinet run of a scene. Pure; analyses each level once. */
export function checkCabinets(scene: PlanScene): CabinetCheck {
  const runs = scene.cabinet_runs ?? [];
  const findings: PlanFinding[] = [];
  const analyses = new Map<string, PlanAnalysis>();
  const analysisFor = (levelId: string) => {
    let an = analyses.get(levelId);
    if (!an) {
      an = analysePlan(scene, levelId);
      analyses.set(levelId, an);
    }
    return an;
  };
  const levelIds = new Set(scene.levels.map((l) => l.id));
  const placedByRun = new Map<string, PlacedModule[]>();
  const orphan = new Set<string>();

  for (const run of runs) {
    const an = levelIds.has(run.level_id) ? analysisFor(run.level_id) : null;
    const ax = an ? runAxis(run, an) : null;
    const placed = placeModules(run, ax);
    placedByRun.set(run.id, placed);

    if (!ax) {
      orphan.add(run.id);
      findings.push(
        finding(
          'CAB-01',
          'error',
          'This cabinet run has lost its wall. Attach it to a wall again or remove it.',
          [run.id],
          null,
        ),
      );
    }
    if (run.length_mm < smallestModule(run.tier))
      findings.push(
        finding('CAB-02', 'error', 'This run is too short for a module.', [run.id], null),
      );
    const sum = run.modules.reduce((s, m) => s + m.width_mm, 0);
    if (sum !== run.length_mm && run.length_mm >= smallestModule(run.tier))
      findings.push(
        finding(
          'CAB-03',
          'error',
          sum < run.length_mm
            ? `The modules leave ${mmText(run.length_mm - sum)} of the run open. Fill with modules or add a filler.`
            : `The modules are ${mmText(sum - run.length_mm)} longer than the run.`,
          [run.id],
          null,
        ),
      );
    for (const p of placed) {
      if (!runKinds(run).includes(p.module.kind))
        findings.push(
          finding(
            'CAB-05',
            'error',
            `A ${MODULE_LIBRARY[p.module.kind].label.toLowerCase()} does not belong in this ${run.family === 'wardrobe' ? 'wardrobe' : run.tier === 'wall' ? 'wall' : 'floor'} run.`,
            [run.id, p.module.id],
            null,
          ),
        );
      else if (!widthAllowed(p.module.kind, p.module.width_mm))
        findings.push(
          finding(
            'CAB-04',
            'error',
            p.module.kind === 'filler'
              ? `A filler must be ${CABINET_FIGURES.filler_min_mm.value} to ${CABINET_FIGURES.filler_max_mm.value} mm wide; this one is ${p.module.width_mm} mm.`
              : `The ${label(p)} is not a library width (${MODULE_LIBRARY[p.module.kind].widths_mm.join(', ')} mm).`,
            [run.id, p.module.id],
            sourceLine(MODULE_LIBRARY[p.module.kind].basis),
            'assumption',
          ),
        );
      if (
        run.tier === 'wall' &&
        p.module.kind === 'wall' &&
        p.module.width_mm - 2 * run.board_mm > CABINET_FIGURES.shelf_span_review_mm.value
      )
        findings.push(
          finding(
            'CAB-14',
            'warning',
            `Needs professional review: the ${label(p)} has a ${mmText(p.module.width_mm - 2 * run.board_mm)} shelf span in ${run.board_mm} mm board, which may sag under load.`,
            [run.id, p.module.id],
            sourceLine(CABINET_FIGURES.shelf_span_review_mm.basis),
            'assumption',
          ),
        );
    }
    if (!ax || !an) continue;
    if (run.start_mm + run.length_mm > ax.wall.length_mm + TOL)
      findings.push(
        finding(
          'CAB-06',
          'error',
          `This run goes ${mmText(run.start_mm + run.length_mm - ax.wall.length_mm)} past the end of its wall.`,
          [run.id],
          null,
        ),
      );
    // Openings on the run's wall: along the wall and in height.
    for (const o of an.openings) {
      const op = o.opening;
      if (op.wall_id !== run.wall_id) continue;
      const o0 = op.offset_mm - op.width_mm / 2 - run.start_mm;
      const o1 = op.offset_mm + op.width_mm / 2 - run.start_mm;
      for (const p of placed) {
        if (p.module.kind === 'open' || p.module.kind === 'filler') continue;
        if (Math.min(p.end_mm, o1) - Math.max(p.start_mm, o0) <= TOL) continue;
        const top = p.bottom_mm + p.height_mm;
        const where = `${mmText(op.offset_mm)} along the wall`;
        if (op.kind === 'window') {
          if (Math.min(top, op.sill_mm + op.height_mm) - Math.max(p.bottom_mm, op.sill_mm) > TOL)
            findings.push(
              finding(
                'CAB-07',
                'error',
                `The ${label(p)} runs across the window at ${where} (sill ${mmText(op.sill_mm)}, head ${mmText(op.sill_mm + op.height_mm)}).`,
                [run.id, p.module.id, op.id],
                null,
              ),
            );
        } else if (run.tier === 'base')
          findings.push(
            finding(
              'CAB-08',
              'error',
              `The ${label(p)} stands across the ${op.kind === 'door' ? 'door' : 'opening'} at ${where}.`,
              [run.id, p.module.id, op.id],
              null,
            ),
          );
      }
    }
    if (run.family === 'wardrobe') findings.push(...wardrobeFindings(scene, run, placed, an));
    if (run.tier !== 'base') continue;
    const sweeps = doorSweeps(an);
    const furniture = scene.furniture.filter((f) => f.level_id === run.level_id);
    for (const p of placed) {
      if (p.poly.length < 3 || p.module.kind === 'open') continue;
      for (const s of sweeps)
        if (overlaps(p.poly, s.poly, TOL))
          findings.push(
            finding(
              'CAB-09',
              'error',
              `The ${label(p)} is in a door's swing.`,
              [run.id, p.module.id, s.id],
              null,
            ),
          );
      for (const f of furniture) {
        if (!overlaps(p.poly, furnitureFootprint(f), TOL)) continue;
        // The generic "kitchen base unit run" piece stands in for the counter the cabinets now
        // replace: one warning per run asks the person to remove it, not a clash per module.
        if (f.category === 'kitchen_base') {
          if (
            !findings.some(
              (x) =>
                x.rule_id === 'CAB-16' &&
                x.element_ids.includes(run.id) &&
                x.element_ids.includes(f.id),
            )
          )
            findings.push(
              finding(
                'CAB-16',
                'warning',
                `This run stands where the generic ${f.item.label.toLowerCase()} is drawn; remove that piece, the cabinets replace it.`,
                [run.id, f.id],
                null,
              ),
            );
          continue;
        }
        findings.push(
          finding(
            'CAB-10',
            'error',
            `The ${label(p)} clashes with ${f.item.label}.`,
            [run.id, p.module.id, f.id],
            null,
          ),
        );
      }
      const c = centre(p.poly);
      const room = roomAt(an, c);
      if (!room || !insideRoom(p.poly, room))
        findings.push(
          finding(
            'CAB-11',
            'warning',
            `The ${label(p)} is not inside a room.`,
            [run.id, p.module.id],
            null,
          ),
        );
    }
  }

  // Facing floor runs: the gap between their fronts at least the work aisle.
  const aisle = KITCHEN_FIGURES.work_aisle_mm;
  const floorRuns = runs.filter((r) => r.tier === 'base' && !orphan.has(r.id));
  for (let i = 0; i < floorRuns.length; i++)
    for (let j = i + 1; j < floorRuns.length; j++) {
      const a = floorRuns[i]!;
      const b = floorRuns[j]!;
      if (a.level_id !== b.level_id) continue;
      const gap = facingGap(placedByRun.get(a.id)!, placedByRun.get(b.id)!);
      if (gap !== null && gap < aisle.value - TOL)
        findings.push(
          finding(
            'CAB-12',
            'warning',
            `The work aisle between these runs is ${mmText(gap)}; ${mmText(aisle.value)} is the guideline for one cook.`,
            [a.id, b.id],
            sourceLine(aisle.basis),
            'guideline',
          ),
        );
    }

  // Runs on the same face and tier must not overlap.
  for (let i = 0; i < runs.length; i++)
    for (let j = i + 1; j < runs.length; j++) {
      const a = runs[i]!;
      const b = runs[j]!;
      if (a.wall_id !== b.wall_id || a.side !== b.side || a.tier !== b.tier) continue;
      const lap =
        Math.min(a.start_mm + a.length_mm, b.start_mm + b.length_mm) -
        Math.max(a.start_mm, b.start_mm);
      if (lap > TOL)
        findings.push(
          finding(
            'CAB-13',
            'error',
            `Two cabinet runs overlap by ${mmText(lap)} on the same wall.`,
            [a.id, b.id],
            null,
          ),
        );
    }

  const blocked = new Set(
    findings.filter((f) => f.severity === 'error').flatMap((f) => f.element_ids),
  );
  return {
    findings,
    runs: runs.map((run) => {
      const modules_mm = run.modules.reduce((s, m) => s + m.width_mm, 0);
      return {
        run,
        state: blocked.has(run.id) ? 'draft' : 'checked',
        closed: modules_mm === run.length_mm,
        modules_mm,
        orphan: orphan.has(run.id),
      };
    }),
  };
}

function centre(poly: Point[]): Point {
  const n = poly.length;
  return {
    x: poly.reduce((s, p) => s + p.x, 0) / n,
    y: poly.reduce((s, p) => s + p.y, 0) / n,
  };
}

/** The clear gap between two parallel floor runs that face each other, or null. */
function facingGap(a: PlacedModule[], b: PlacedModule[]): number | null {
  const fa = a.find((p) => p.poly.length === 4 && p.depth_mm > 0);
  const fb = b.find((p) => p.poly.length === 4 && p.depth_mm > 0);
  if (!fa || !fb) return null;
  // Each footprint: [face start, face end, front end, front start].
  const dirA = unit(fa.poly[0]!, fa.poly[1]!);
  const inA = unit(fa.poly[1]!, fa.poly[2]!);
  const inB = unit(fb.poly[1]!, fb.poly[2]!);
  if (!dirA || !inA || !inB) return null;
  if (inA.x * inB.x + inA.y * inB.y > -0.999) return null; // not facing each other
  const frontA = Math.max(...a.map((p) => p.depth_mm));
  const frontB = Math.max(...b.map((p) => p.depth_mm));
  const faceDist =
    (fb.poly[0]!.x - fa.poly[0]!.x) * inA.x + (fb.poly[0]!.y - fa.poly[0]!.y) * inA.y;
  if (faceDist <= 0) return null;
  // Only when they overlap along the run direction.
  const span = (ps: PlacedModule[]) => {
    const ts = ps.flatMap((p) =>
      p.poly.map((q) => (q.x - fa.poly[0]!.x) * dirA.x + (q.y - fa.poly[0]!.y) * dirA.y),
    );
    return [Math.min(...ts), Math.max(...ts)] as const;
  };
  const [a0, a1] = span(a);
  const [b0, b1] = span(b);
  if (Math.min(a1, b1) - Math.max(a0, b0) <= TOL) return null;
  return faceDist - frontA - frontB;
}

function unit(p: Point, q: Point): Point | null {
  const l = Math.hypot(q.x - p.x, q.y - p.y);
  return l > 0 ? { x: (q.x - p.x) / l, y: (q.y - p.y) / l } : null;
}
