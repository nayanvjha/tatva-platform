// IE-M5 step 2: the arm runner for the bench-ie benchmark rooms (TATVA-INTELLIGENCE-ENGINE/14 arms
// A, B, C, E, F; D is skipped on D-VD-01). Builds each room's plan and benchmark camera from
// @tatva/design, runs the arms through one image adapter, scores every picture with lineAlignment,
// and writes ie-m5-arms.json and ie-m5-arms.md. No pass mark (step 4 is the founder's decision).
//
// Needs @tatva/ai and @tatva/design built (pnpm -r --filter "./packages/**" build).
//
// Fake run (no spend):
//   TATVA_IE_GUIDED_IMAGE=on APP_ENV=local node scripts/ie-m5-arms.mjs
// Real run (spends; only with --real and a cap in paise, inside the Rs 15,000 envelope):
//   TATVA_IE_GUIDED_IMAGE=on APP_ENV=staging GEMINI_API_KEY=... \
//     node scripts/ie-m5-arms.mjs --provider gemini --real --max-paise 5000 [--samples 1]
// Options: --provider fake|gemini|openai-image  --model <id>  --rooms id,id  --arms A,B,C,E,F
//          --samples n  --out <dir>  --save-pictures (always on with --real: a paid picture is never lost)
// The key is read from the environment only (GEMINI_API_KEY or OPENAI_API_KEY).
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ai from '../packages/ai/dist/index.js';
import bench from '../packages/design/dist/plan/bench-ie/index.js';
import benchGuide from '../packages/design/dist/plan/bench-ie/guide.js';

const {
  FakeAdapter,
  GeminiAdapter,
  OpenAiImageAdapter,
  GEMINI_DEFAULT_IMAGE_MODEL,
  OPENAI_IMAGE_DEFAULT_MODEL,
  guideFetch,
  runArms,
  reportMarkdown,
  decodeConceptGrey,
} = ai;
const { BENCH_IE_ROOMS, BENCH_IE_HOME, BENCH_IE_SET, BENCH_IE_LABEL } = bench;
const { benchGuideRoom } = benchGuide;

function parseArgs(argv) {
  const out = { provider: 'fake', real: false, samples: 1, out: 'ie-m5-out', savePictures: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`missing value for ${a}`);
      return v;
    };
    if (a === '--provider') out.provider = next();
    else if (a === '--model') out.model = next();
    else if (a === '--real') out.real = true;
    else if (a === '--max-paise') out.maxPaise = Number(next());
    else if (a === '--samples') out.samples = Number(next());
    else if (a === '--rooms') out.rooms = next().split(',');
    else if (a === '--arms') out.arms = next().split(',');
    else if (a === '--out') out.out = next();
    else if (a === '--save-pictures') out.savePictures = true;
    else throw new Error(`unknown option ${a}`);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const guides = new Map();
let provider;
let model;
if (args.provider === 'fake') {
  provider = new FakeAdapter();
  model = args.model ?? 'fake-image-1';
} else if (args.provider === 'gemini' || args.provider === 'openai-image') {
  const keyName = args.provider === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY';
  const key = process.env[keyName];
  if (!key) {
    console.error(`not run: no key here (${keyName} is not set). Nothing was spent.`);
    process.exit(3);
  }
  if (!args.real || !Number.isInteger(args.maxPaise)) {
    console.error('a real adapter needs --real and --max-paise <integer paise>');
    process.exit(2);
  }
  const f = guideFetch(guides, fetch);
  provider =
    args.provider === 'gemini' ? new GeminiAdapter(key, f) : new OpenAiImageAdapter(key, f);
  model =
    args.model ??
    (args.provider === 'gemini' ? GEMINI_DEFAULT_IMAGE_MODEL : OPENAI_IMAGE_DEFAULT_MODEL);
} else {
  console.error('usage: --provider fake|gemini|openai-image');
  process.exit(2);
}

// PNG is read in @tatva/ai; a JPEG or WebP answer is read with the repo's existing sharp (from
// packages/db), if it loads, so no new dependency is added.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let sharp = null;
try {
  sharp = createRequire(join(repoRoot, 'packages/db/package.json'))('sharp');
} catch {
  sharp = null;
}
console.log(
  `IE-M5 arms: JPEG and WebP decoder ${sharp ? 'loaded (sharp)' : 'NOT loaded: such pictures are saved but not scored'}`,
);
async function decode(concept) {
  const png = decodeConceptGrey(concept);
  if (png || !sharp) return png;
  try {
    const { data, info } = await sharp(Buffer.from(concept.bytes))
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 1) return null;
    return { width: info.width, height: info.height, data: new Uint8Array(data) };
  } catch {
    return null;
  }
}

const specs = [...BENCH_IE_ROOMS, BENCH_IE_HOME].filter(
  (s) => !args.rooms || args.rooms.includes(s.id),
);
const rooms = specs.map((s) => benchGuideRoom(s));
const outDir = resolve(args.out);
mkdirSync(outDir, { recursive: true });
const report = await runArms({
  provider,
  model_id: model,
  rooms,
  ...(args.arms ? { arms: args.arms } : {}),
  samples: args.samples,
  real: args.real,
  ...(args.maxPaise !== undefined ? { max_paise: args.maxPaise } : {}),
  env: process.env,
  guides,
  decode,
  set: BENCH_IE_SET,
  label: BENCH_IE_LABEL,
  onPicture:
    args.savePictures || args.real
      ? ({ room_id, arm, index, concept }) => {
          const ext = concept.mime.split('/')[1];
          writeFileSync(join(outDir, `${room_id}-${arm}-${index}.${ext}`), concept.bytes);
        }
      : undefined,
});
for (const [sha, png] of guides) {
  const room = report.rooms.find((r) => r.guide_sha256 === sha);
  if (room) writeFileSync(join(outDir, `${room.id}-guide.png`), png);
}
writeFileSync(join(outDir, 'ie-m5-arms.json'), `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(join(outDir, 'ie-m5-arms.md'), reportMarkdown(report));
console.log(
  `IE-M5 arms: ${report.rooms.length} rooms, mode ${report.mode}, spent ${report.spent_paise_estimate} paise (estimate)` +
    `${report.stopped_by_cap ? ', STOPPED BY CAP' : ''}; wrote ${outDir}`,
);
