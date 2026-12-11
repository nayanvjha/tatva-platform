import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PlanScene, type CabinetModuleKind, type PlanCabinetRun } from '@tatva/contracts';
import { cabinetHardware } from '../../modules/hardware';
import { cutListCsv, hardwareCsv, scheduleCsv } from '../../modules/cutlist';
import { cabinetFootprints } from '../../modules/geometry';
import { runsFromCandidate } from '../../modules/from-candidate';
import { MODULE_LIBRARY } from '../../modules/library';
import { cabinetSchedule, runParts } from '../../modules/parts';
import { analysePlan } from '../analyse';
import { planToGlb } from '../export-plan-gltf';
import { blank, rect } from '../fixtures/wet-plans';
import { kitchenLayoutCandidates } from '../kitchen';
import { compilePart } from './compile';

/**
 * AHS-P04.2: what existing cabinet runs produce today, pinned by hash. The hashes were taken on
 * main 4dd9aa94 before the P04.2 geometry layer existed. The layer is opt-in (only
 * `cabinetModuleGeometry`, `cabinetRunGeometry` and the `cabinet_run` compile input read it), so
 * with the part model off a plan's cut list, hardware, schedule, 2D footprints, plan GLB and each
 * module's compiled program stay byte for byte what they were.
 */
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');

function kitchenScene() {
  const p = rect(blank(), 0, 0, 3_600, 2_400, 'Kitchen', 'kitchen');
  const an = analysePlan(p);
  const l = kitchenLayoutCandidates(p, an, p.rooms[0]!.id).candidates.find(
    (c) => c.kind === 'l_shape' && c.fits,
  )!;
  const made = runsFromCandidate(l, an, p.levels[0]!.id, 'k');
  return { scene: PlanScene.parse({ ...p, cabinet_runs: made.runs }), an, runs: made.runs };
}

describe('AHS-P04.2 existing cabinet output is unchanged (part model off)', () => {
  it('cut list, hardware, schedule, footprints and plan GLB', () => {
    const { scene, an, runs } = kitchenScene();
    const parts = runs.flatMap((r) => runParts(r));
    const got = {
      cutlist: sha(cutListCsv(parts)),
      hardware: sha(hardwareCsv(cabinetHardware(runs))),
      schedule: sha(scheduleCsv(cabinetSchedule(runs))),
      footprints: sha(JSON.stringify(cabinetFootprints(runs, an, scene.levels[0]!.id))),
      glb: sha(planToGlb(scene).glb),
    };
    expect(got).toEqual(PINNED);
  });

  it('every kitchen module kind compiles to the same program as before', () => {
    const got: Record<string, string> = {};
    for (const kind of Object.keys(MODULE_LIBRARY) as CabinetModuleKind[]) {
      if (kind === 'wardrobe') continue;
      const { scene } = kitchenScene();
      const host = scene.cabinet_runs![0]!;
      const width = MODULE_LIBRARY[kind].widths_mm[0] ?? 600;
      const run: PlanCabinetRun = {
        ...host,
        id: 'pin',
        tier: MODULE_LIBRARY[kind].tier,
        length_mm: width,
        modules: [{ id: 'm1', kind, width_mm: width }],
      };
      const s = PlanScene.parse({ ...scene, cabinet_runs: [run] });
      const j = compilePart(
        { kind: 'cabinet', scene: s, run_id: 'pin', module_id: 'm1' },
        'manifold',
      );
      got[kind] = j.job ? sha(j.job.program) : `refused ${j.findings.map((f) => f.rule).join(',')}`;
    }
    expect(got).toEqual(PINNED_PROGRAMS);
  });
});

const PINNED = {
  cutlist: 'ee150750008ad1f776b826f4da841ec766d0945e167975f0327c75ecda45de99',
  footprints: 'ee8ed3ec6b5f7736a230fc1ab893bab9a3843889f666415c9af9a0ced1061d8b',
  glb: 'a875439fa7063790b76258df4c00e1ea431aea81ccfd2e5f5549c8f85cb57778',
  hardware: '6d173765965d7c789784a407c63662948f76545c781e990077363aadda6deece',
  schedule: '7a31cd0d1952c7b7b77c9252064813d8c82ea87bc4e13602622c08493b5f02c7',
};
const PINNED_PROGRAMS = {
  appliance_housing: '4062658d06df754e7f60548fd4219446e07d9fb092556a8f8bc2247fdf2b4427',
  base: 'c6a2f38c9f89210277e1a98c22a618895054aac3ee167f9d2eafcfbfd40d0500',
  corner_base: 'b5a3ffa84b027a59bc480147c16d17ba08317bc737684ecb41f37d0e16609253',
  drawer_base: '499de71aabd22d6e42fda1384d5e0473f73d99dafd98ecf613211dfcada08d41',
  filler: 'ada80691c11967a9bbdbd193655fe7116443195a5425bd4cd0f70f792f7215e3',
  hob_base: 'c6a2f38c9f89210277e1a98c22a618895054aac3ee167f9d2eafcfbfd40d0500',
  // An open space has no parts, so there is nothing to compile.
  open: 'refused PS-01',
  sink_base: '528cc7d31b14e41dbb3aecd2e8ca1ba9732e58b976c0dab095c8f4afb215b4a4',
  tall: 'ce5631cbab98bc510706da952cb9f7e46ecb8f494506427144ec9357e9b3fed6',
  wall: '6c8f53de4614b1642f82c21b5caeeb5d3f3a32810e749d0c5ed2c554e57a9e4e',
};
