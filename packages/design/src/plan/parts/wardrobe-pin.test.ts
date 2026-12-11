import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PlanScene, type PlanCabinetRun, type WardrobeInside } from '@tatva/contracts';
import { cabinetHardware } from '../../modules/hardware';
import { cutListCsv, hardwareCsv, scheduleCsv } from '../../modules/cutlist';
import { cabinetFootprints } from '../../modules/geometry';
import { cabinetSchedule, runParts } from '../../modules/parts';
import { analysePlan } from '../analyse';
import { planToGlb } from '../export-plan-gltf';
import { blank, rect, wallAt } from '../fixtures/wet-plans';
import { compilePart } from './compile';

/**
 * AHS-P04.3: what existing wardrobe runs (W3.04) produce today, pinned by hash. `cabinet-pin.test.ts`
 * pins the kitchen and skips wardrobes, so these hashes were taken on main ec5a7996, before the
 * P04.3 wardrobe layer existed. The layer is opt-in (only `wardrobeModuleGeometry`,
 * `wardrobeRunGeometry` and the `wardrobe_run` compile input read it), so a wardrobe's cut list,
 * hardware, schedule, 2D footprints, plan GLB and its `cabinet` and `cabinet_run` programs stay
 * byte for byte what they were.
 */
const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const INSIDES: readonly WardrobeInside[] = ['long_hanging', 'double_hanging', 'shelves', 'drawers'];

/** A 3,600 by 3,000 mm bedroom with a wardrobe run on its top wall (y = 0). */
function wardrobeScene(runs: (wall: string, level: string) => PlanCabinetRun[]) {
  const p = rect(blank(), 0, 0, 3_600, 3_000, 'Bedroom', 'bedroom');
  const w = wallAt(p, 1_800, 0);
  const made = runs(w.id, p.levels[0]!.id);
  return { scene: PlanScene.parse({ ...p, cabinet_runs: made }), runs: made };
}

const wardrobe = (
  wall: string,
  level: string,
  over: Partial<PlanCabinetRun> & Pick<PlanCabinetRun, 'modules' | 'length_mm'>,
): PlanCabinetRun => ({
  id: 'wr',
  level_id: level,
  wall_id: wall,
  side: 'right',
  tier: 'base',
  start_mm: 0,
  carcass: 'bwp_ply',
  board_mm: 18,
  shutter_finish: null,
  hardware: 'standard',
  family: 'wardrobe',
  shutter: 'hinged',
  ...over,
});

describe('AHS-P04.3 existing wardrobe output is unchanged (part model off)', () => {
  it('cut list, hardware, schedule, footprints and plan GLB of a hinged and a sliding run', () => {
    const all: Record<string, Record<string, string>> = {};
    for (const shutter of ['hinged', 'sliding'] as const) {
      const { scene, runs } = wardrobeScene((wall, level) => [
        wardrobe(wall, level, {
          shutter,
          length_mm: 2_400,
          modules: INSIDES.map((inside, i) => ({
            id: `s${i + 1}`,
            kind: 'wardrobe',
            width_mm: 600,
            inside,
            ...(i % 2 === 0 ? { loft_mm: 450 } : {}),
          })),
        }),
      ]);
      const an = analysePlan(scene);
      const parts = runs.flatMap((r) => runParts(r));
      const got = {
        cutlist: sha(cutListCsv(parts)),
        hardware: sha(hardwareCsv(cabinetHardware(runs))),
        schedule: sha(scheduleCsv(cabinetSchedule(runs))),
        footprints: sha(JSON.stringify(cabinetFootprints(runs, an, scene.levels[0]!.id))),
        glb: sha(planToGlb(scene).glb),
      };
      all[shutter] = got;
    }
    expect(all).toEqual(PINNED_WARDROBE);
  });

  it('every inside, hinged and sliding, with and without a loft: the same cabinet and cabinet_run programs', () => {
    const got: Record<string, string> = {};
    for (const shutter of ['hinged', 'sliding'] as const)
      for (const inside of INSIDES)
        for (const loft of [0, 450]) {
          const { scene } = wardrobeScene((wall, level) => [
            wardrobe(wall, level, {
              shutter,
              length_mm: 800,
              modules: [
                {
                  id: 'm1',
                  kind: 'wardrobe',
                  width_mm: 800,
                  inside,
                  ...(loft ? { loft_mm: loft } : {}),
                },
              ],
            }),
          ]);
          const key = `${shutter} ${inside} loft ${loft}`;
          const prog = (input: Parameters<typeof compilePart>[0]) => {
            const j = compilePart(input, 'manifold');
            return j.job
              ? sha(j.job.program)
              : `refused ${j.findings.map((f) => f.rule).join(',')}`;
          };
          got[`${key} cabinet`] = prog({ kind: 'cabinet', scene, run_id: 'wr', module_id: 'm1' });
          got[`${key} cabinet_run plain`] = prog({
            kind: 'cabinet_run',
            scene,
            run_id: 'wr',
            visual: false,
          });
          got[`${key} cabinet_run visual`] = prog({ kind: 'cabinet_run', scene, run_id: 'wr' });
        }
    expect(got).toEqual(PINNED_WARDROBE_PROGRAMS);
  });
});

const PINNED_WARDROBE: Record<string, Record<string, string>> = {
  hinged: {
    cutlist: 'a7ac93b8b624a187a24b6a51acac9355086c52582603e6f2c1680ee9d997deca',
    footprints: '02255d32db8e5fa00f25b55748044ac1ef6a1be72a982ff3dcc16c70061ab835',
    glb: '5dd9fabb02e2a94c6f4dee7ed011f8c2ae7365adad3f2bdc8c2dbba61f7bd92f',
    hardware: '96d60a1a985d41a01a1d34a00c1ce00b2c0799fd70b6b57454f6b646d3d94460',
    schedule: '0df186dc191561208715a358b4f8eb5de81151d820124f2b509ca9a47d82496d',
  },
  sliding: {
    cutlist: 'f8513fe989abf4547887978f4a4125c4158feefb2d8bd45b920658a689d9751b',
    footprints: '02255d32db8e5fa00f25b55748044ac1ef6a1be72a982ff3dcc16c70061ab835',
    glb: '5dd9fabb02e2a94c6f4dee7ed011f8c2ae7365adad3f2bdc8c2dbba61f7bd92f',
    hardware: 'dbb8992b6cd08f4eb6e0b3a775ed4231b7d059e45ec2cd6df2d9308d389d7699',
    schedule: '0df186dc191561208715a358b4f8eb5de81151d820124f2b509ca9a47d82496d',
  },
};
const PINNED_WARDROBE_PROGRAMS: Record<string, string> = {
  'hinged long_hanging loft 0 cabinet':
    'f2327720e334e36b3224c76c87a9f28da62128418b70ef50b613229f61effa47',
  'hinged long_hanging loft 0 cabinet_run plain':
    '8505513bbac28dbb85068050deb33b3efb0faf4a31d45a4baa6bfbf9f50760b6',
  'hinged long_hanging loft 0 cabinet_run visual':
    'fe1afb1f8fce344bd4e4b54bccbceed25f3a0c9d8bd9135c7501423187af860c',
  'hinged long_hanging loft 450 cabinet':
    '09ca2865e00ae44450689f2cb02dc871c853016888f712f46adb4370d6ac2910',
  'hinged long_hanging loft 450 cabinet_run plain':
    'b28bcaa218445d18c2bb125b25f056da2b0ad3fcec646b14f768866acac77148',
  'hinged long_hanging loft 450 cabinet_run visual':
    '47fdea62a2b29c36b4364071caf79223d46ddb0ccc884bc92d167e8b4efae107',
  'hinged double_hanging loft 0 cabinet':
    '8aa542ebb44bb791adcd332a4a3d82b0fab12209a1394dd58aef62cea17b2e34',
  'hinged double_hanging loft 0 cabinet_run plain':
    'da1cef9f6acb2b536179f91cbc6c8b873f3b7ce7a5fb2f5c80d4e91885952db8',
  'hinged double_hanging loft 0 cabinet_run visual':
    '0ed7922e6941149e00297ce727856b3fbeeab7b287ea03acd715b3f730c7a897',
  'hinged double_hanging loft 450 cabinet':
    '5667a878ea9308ebc3dbed500dd42de1ba609102f66808a8d63e5181268dd687',
  'hinged double_hanging loft 450 cabinet_run plain':
    '2937d0dd7388200ad41132e8a8f268ecfc97d962fda42f4109df86bce5741c5e',
  'hinged double_hanging loft 450 cabinet_run visual':
    'ae3c04d3425c53c328a5acd8bac86812b24157733983469ad2160c7e726fbcc1',
  'hinged shelves loft 0 cabinet':
    '71c13bac3d3ac1a1efa70165e12380e10f43598ec5c11452dc80c822c51b8cf8',
  'hinged shelves loft 0 cabinet_run plain':
    '07c779677d247a53993aa2fee08128284116fd1169ae8cb75131ca405049274a',
  'hinged shelves loft 0 cabinet_run visual':
    'b669328296d65b9bb95f4cbd8b6cafae0d09ec7f43e19c4ae46d80ab92ae3e70',
  'hinged shelves loft 450 cabinet':
    '545f5987764ebba33a62b552f524dc7667e25030106fc8b39057ba8bb621eec8',
  'hinged shelves loft 450 cabinet_run plain':
    '368d023b1ea7be76d6d5d2cebe510d8c39aa09ed79ec3a658db6a2f694db4209',
  'hinged shelves loft 450 cabinet_run visual':
    '11271027298a90e7b21d8c65e79e268ffdddfa01da1f1b920af9bd22741ce013',
  'hinged drawers loft 0 cabinet':
    '3c7a64b2a728a860166e6084744d107dbb35d1cea48670b26e37eb8081841248',
  'hinged drawers loft 0 cabinet_run plain':
    'ecae3c1f8459975d808558b7ff4e89f5ca8e6aa650f32cca21540fc0f8446d1e',
  'hinged drawers loft 0 cabinet_run visual':
    '80d3f67aded62b9fdc254c54405074dd6d37a37962053e2af3a020352fb042bd',
  'hinged drawers loft 450 cabinet':
    '05dea90a9d2f06cba83dd75c6286062810ce31bc5492b590dd07baf096b087ed',
  'hinged drawers loft 450 cabinet_run plain':
    'a1de9628253c27efca731a106712506b5af91445859c72ff57104d0c01e4fd03',
  'hinged drawers loft 450 cabinet_run visual':
    '3fb3c46463fbb73aa2e7b6d7a9f2927ff121952adefb94a61975b81cdec4a260',
  'sliding long_hanging loft 0 cabinet':
    '1f68eb73e1ef2c56cec5b406ae03c0457fb279f8d82936b210654a0f6dfdd871',
  'sliding long_hanging loft 0 cabinet_run plain':
    '99f4e375b80fc19803e95aef23809129917f8e7c80580df3f20ff6a97e70993c',
  'sliding long_hanging loft 0 cabinet_run visual':
    '5e98bdfb72885329f63f572c8b617c57a804d8614eef0e10700e049f922cd310',
  'sliding long_hanging loft 450 cabinet':
    '11c7432d533a0c303a2b04074bca876d284bf557e4a103d6cafd68b2ba8fe904',
  'sliding long_hanging loft 450 cabinet_run plain':
    '1d77967d00aab046570925a264f1751a5d31820568c22599623cf4e6dd17117c',
  'sliding long_hanging loft 450 cabinet_run visual':
    '84f98f7f043091e1054c5ed65cfa27b1386f224ffa1b348a5f0f1f3f5d14f8a3',
  'sliding double_hanging loft 0 cabinet':
    'd80de269bcca6678eb4588a7455a2e146f937da2320bf7678e5ec40068cd8528',
  'sliding double_hanging loft 0 cabinet_run plain':
    'd4424848b271f6b341fa44db9020aea7aec0c4dc57e2033a087b62f317b53d3e',
  'sliding double_hanging loft 0 cabinet_run visual':
    '59c417b14aae0bdf2fa98405b6709a21c724eab89527292d3ca59a351ef331c4',
  'sliding double_hanging loft 450 cabinet':
    '5d4c4d9ef476b048db08b932ea70b382fe3204c405e2a5003df55bd482736fb0',
  'sliding double_hanging loft 450 cabinet_run plain':
    '11cdafbed0b7d7d40b9250367f6efc60724d51d783ac7284fe723ec2b0d9586a',
  'sliding double_hanging loft 450 cabinet_run visual':
    'f719ee2f66a3140f606be581091465552c3c38e4e6cd9dbe61b57072da9049d3',
  'sliding shelves loft 0 cabinet':
    '8342138a040155f24a4a525497fce77f27c70db341c24e424b530b743a756c24',
  'sliding shelves loft 0 cabinet_run plain':
    '278f50b135f567b12f78cc74e63bd050bd89f74eb279309b44b37b16bbd2c548',
  'sliding shelves loft 0 cabinet_run visual':
    '70b3d30f6cabcac7a7bafe8e2d1ead1d1e20fb2e00d4b021e7de8b90e42d1b04',
  'sliding shelves loft 450 cabinet':
    '32edcc50fbbd5c61110f69f2be6d874967671f091e71dab680f0766ab161339e',
  'sliding shelves loft 450 cabinet_run plain':
    'e22929fb8bb4be15bd9b937c7229c3363cff22cbea436bb961b551376561a403',
  'sliding shelves loft 450 cabinet_run visual':
    '856d53884858f0b273b4865d21acbcd29218a4205fb28ee92f016f7c653af2cf',
  'sliding drawers loft 0 cabinet':
    '0e389331225255aa2ea1bb457e4434af81554c4e39af48fd4073fde4cacb11a2',
  'sliding drawers loft 0 cabinet_run plain':
    '3323c09936fa90b65a47cfd7413a89b168d3ba951572ac37343557af27da9e6c',
  'sliding drawers loft 0 cabinet_run visual':
    'f7b0e372dbdc04020eb7d397d7f4fda0eb05aeb0e7297a4b0e33e494f1a06b6d',
  'sliding drawers loft 450 cabinet':
    '241cc88b6b9424af0d84986991c27526e28ce15eaab5fbaff0e6f2a7092d1600',
  'sliding drawers loft 450 cabinet_run plain':
    'a07bfc695a91d7c943c89aecf40db35093305d50b1b37be2276e9802ad5e027b',
  'sliding drawers loft 450 cabinet_run visual':
    '8213bd8f8e331dce3091115beef410a5846ce1adb01f9b2c757b406a5660156b',
};
