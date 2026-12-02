import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DEFAULT_FRAGMENTS_V4,
  FakeAdapter,
  METRIC_WORK_WIDTH,
  ROOM_CHECK_PROMPT_VERSION,
  ROOM_CHECK_SYSTEM_J1,
  aiAdapters,
  boxMask,
  certificationIssues,
  compile,
  compileEdit,
  compositeOutside,
  drawSyntheticRoom,
  encodePng,
  factFailures,
  methodVersions,
  outsideMaskChange,
  parseJudgement,
  parseSyntheticRef,
  qualityMetrics,
  resizeMask,
  roomCheckUserText,
  specFromControlsV3,
  syntheticPng,
  type GreyRaster,
  type RegionMask,
  type RgbRaster,
} from '@tatva/ai';
import {
  Ai3AcceptanceManifest,
  FURNITURE_PARAMETER_INFO,
  FURNITURE_REQUIRED_PARAMETERS,
  FurnitureSpecModelOutput,
  MemberCheckItem,
  ROOM_CHECK_JSON_SCHEMA,
  RoomEvalManifest,
  certificationClaims,
  type Ai3AcceptanceCase,
  type Ai3AcceptanceCaseResult,
  type FurnitureGivenValue,
  type FurnitureSpecCategory,
  type FurnitureStoredValue,
  type StructuredRequest,
  type AiFileRef,
  type AiImageInput,
  type AiProvider,
  type FailureCode,
  type FailureSource,
  type GenerationSpec,
  type ImageEditRequest,
  type ProviderFeatures,
  type RoomCheckJudgement,
  type RoomEvalCase,
  type RoomEvalCaseResult,
  type RoomEvalSummary,
} from '@tatva/contracts';
import { MATERIAL_CARDS, paletteRoles, type PaletteColour } from '@tatva/core';
import {
  FURNITURE_MATERIAL_PARTS,
  clearanceLines,
  finishFurnitureSpec,
  furnitureParameterCheck,
  runEngineeringChecks,
  typedRoomScene,
  type FurnitureAllowedMaterial,
} from '@tatva/design';

/**
 * ARD 12 room image evaluation harness (prompt 12 E "Harness script", D-ARD-20, D-ARD-21).
 * `pnpm --filter @tatva/api eval:room -- --provider fake` (default) runs every manifest case through
 * the real prompt compiler and the fake adapter, computes the free code metrics and the fake judge,
 * and prints the summary (the CI test is `test/ai/room-eval.test.ts`).
 *
 * A real provider runs only when every gate in `checkRoomEvalGate` passes: the provider's key name
 * is set (its value is never printed), APP_ENV is staging, `--real --confirm-spend`, a `--max-cases`
 * cap, no private case for a provider that trains on inputs, and the estimate plus the month's AI
 * spend stays within `ai.envelope_paise_month`. Exit codes: 0 done, 1 gate refused, 2 manifest
 * invalid, 3 no adapter registered, 4 every case failed. No pass threshold lives here.
 */

export const SET_VERSION = 'room-image/v1';
export const MANIFEST_FILE = 'room-image-v1.json';

/** The key each image provider needs (names only). */
export const PROVIDER_KEYS: Readonly<Record<string, string>> = {
  gemini: 'GEMINI_API_KEY',
  'openai-image': 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

/** Models the harness asks each candidate for (the 03B defaults). */
export const CANDIDATE_MODELS: Readonly<Record<string, string>> = {
  fake: 'fake-image-1',
  gemini: 'gemini-nano-banana-2.1',
  'openai-image': 'gpt-image-2',
};
export const JUDGE_MODEL = 'claude-sonnet-5-5';

// ---------------------------------------------------------------------------------------------
// Manifest

export function manifestSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export interface ManifestIssue {
  path: string;
  message: string;
}

const DATA_URI = /data:[a-z]+\/[a-z0-9.+-]+;base64,/i;
const WEB_URL = /\b(?:https?|s3|ftp):\/\//i;
const ABSOLUTE = /(?:^|["\s])(?:\/(?:Users|Volumes|home|tmp|var|private)\/|[A-Za-z]:\\)/;

/** Schema plus the content rules: no data URIs, web addresses or absolute paths anywhere. */
export function validateManifestText(text: string): {
  manifest: RoomEvalManifest | null;
  issues: ManifestIssue[];
} {
  const issues: ManifestIssue[] = [];
  if (DATA_URI.test(text)) issues.push({ path: '$', message: 'data URI found' });
  if (WEB_URL.test(text)) issues.push({ path: '$', message: 'web address found' });
  if (ABSOLUTE.test(text)) issues.push({ path: '$', message: 'absolute path found' });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { manifest: null, issues: [...issues, { path: '$', message: 'not JSON' }] };
  }
  const parsed = RoomEvalManifest.safeParse(json);
  if (!parsed.success) {
    for (const i of parsed.error.issues)
      issues.push({ path: i.path.join('.'), message: i.message });
    return { manifest: null, issues };
  }
  const ids = new Set<string>();
  parsed.data.cases.forEach((c, n) => {
    if (ids.has(c.id)) issues.push({ path: `cases.${n}.id`, message: 'duplicate id' });
    ids.add(c.id);
    for (const r of [c.input, ...(c.references ?? []).map((x) => x.ref)]) {
      if (r.source === 'sample' && !/^[a-z0-9-]+\.(?:jpg|png|webp)$/.test(r.ref))
        issues.push({ path: `cases.${n}`, message: 'sample ref must be a basename' });
      if (r.source === 'synthetic' && !parseSyntheticRef(r.ref))
        issues.push({ path: `cases.${n}`, message: 'unknown synthetic scene' });
    }
    if (c.mask && c.mask.source === 'synthetic' && !maskRefOk(c.mask.ref, c.input.source))
      issues.push({
        path: `cases.${n}.mask`,
        message: 'mask ref must be region:<part> (synthetic input) or box:x0,y0,x1,y1',
      });
  });
  return { manifest: issues.length ? null : parsed.data, issues };
}

const BOX_RE =
  /^box:(0(?:\.\d+)?|1(?:\.0+)?),(0(?:\.\d+)?|1(?:\.0+)?),(0(?:\.\d+)?|1(?:\.0+)?),(0(?:\.\d+)?|1(?:\.0+)?)$/;
const REGION_RE = /^region:(window|door|sofa|floor|back_wall)$/;

function maskRefOk(ref: string, inputSource: string): boolean {
  if (REGION_RE.test(ref)) return inputSource === 'synthetic';
  const m = BOX_RE.exec(ref);
  return !!m && Number(m[1]) < Number(m[3]) && Number(m[2]) < Number(m[4]);
}

// ---------------------------------------------------------------------------------------------
// Gate (D-ARD-20)

export interface GateInput {
  provider: string;
  real: boolean;
  confirmSpend: boolean;
  appEnv: string | undefined;
  /** Environment variables; only presence of the provider's key name is read. */
  env: Readonly<Record<string, string | undefined>>;
  /** Adapter names registered in this environment. */
  registered: readonly string[];
  features: ProviderFeatures | undefined;
  cases: readonly RoomEvalCase[];
  maxCases: number | undefined;
  /** Estimated paise per case (image call plus judge), from the adapters. */
  estimatePerCasePaise: number;
  monthSpendPaise: number;
  envelopePaise: number | undefined;
}

export type GateResult =
  | { ok: true; cases: RoomEvalCase[]; estimate_paise: number; record: Record<string, unknown> }
  | { ok: false; code: 1 | 3; reasons: string[]; record: Record<string, unknown> };

export function checkRoomEvalGate(g: GateInput): GateResult {
  const record: Record<string, unknown> = {
    provider: g.provider,
    app_env: g.appEnv ?? null,
    real: g.real,
  };
  if (g.provider === 'fake') {
    if (g.appEnv !== 'local' && g.appEnv !== 'test' && g.appEnv !== undefined)
      return {
        ok: false,
        code: 1,
        reasons: [
          `Refused: the fake adapter runs only locally and in tests, not on ${g.appEnv} (D-EC-02)`,
        ],
        record,
      };
    const cases = g.cases.slice(0, g.maxCases ?? g.cases.length);
    return { ok: true, cases, estimate_paise: 0, record: { ...record, cases: cases.length } };
  }
  const reasons: string[] = [];
  const keyName = PROVIDER_KEYS[g.provider];
  if (!g.real || !g.confirmSpend)
    reasons.push('Refused: a real provider run needs both --real and --confirm-spend');
  if (!keyName) reasons.push(`Refused: ${g.provider} is not an image candidate`);
  else if (!g.env[keyName]) reasons.push(`Refused: ${keyName} is not set`);
  if (g.appEnv !== 'staging')
    reasons.push(`Refused: real runs happen on staging only (APP_ENV is ${g.appEnv ?? 'unset'})`);
  if (g.maxCases === undefined || !Number.isInteger(g.maxCases) || g.maxCases < 1)
    reasons.push('Refused: a real run needs --max-cases <n>');
  const cases = g.cases.slice(0, g.maxCases ?? 0);
  if (g.features?.trains_on_inputs && cases.some((c) => hasPrivate(c)))
    reasons.push(
      `Refused: ${g.provider} may train on inputs and the run holds private team photos`,
    );
  const estimate = cases.length * g.estimatePerCasePaise;
  record.cases = cases.length;
  record.estimate_paise = estimate;
  record.month_spend_paise = g.monthSpendPaise;
  record.envelope_paise = g.envelopePaise ?? null;
  if (g.envelopePaise === undefined)
    reasons.push('Refused: no ai.envelope_paise_month is set, so the spend cannot be bounded');
  else if (g.monthSpendPaise + estimate > g.envelopePaise)
    reasons.push(
      `Refused: the estimate (${estimate} paise) plus this month's AI spend (${g.monthSpendPaise} paise) exceeds the remaining monthly AI cap (${g.envelopePaise} paise)`,
    );
  if (reasons.length) return { ok: false, code: 1, reasons, record };
  if (!g.registered.includes(g.provider))
    return {
      ok: false,
      code: 3,
      reasons: [`No adapter registered for ${g.provider}; nothing was called`],
      record,
    };
  return { ok: true, cases, estimate_paise: estimate, record };
}

const hasPrivate = (c: RoomEvalCase) =>
  c.input.source === 'private' ||
  (c.references ?? []).some((r) => r.ref.source === 'private') ||
  c.mask?.source === 'private';

// ---------------------------------------------------------------------------------------------
// Imaging (sharp is an api devDependency for this script and its tests only)

export interface Imaging {
  info(bytes: Uint8Array): Promise<{ width: number; height: number; mime: AiFileRef['mime'] }>;
  grey(bytes: Uint8Array, width: number, height: number): Promise<GreyRaster>;
  rgb(bytes: Uint8Array, width: number, height: number): Promise<RgbRaster>;
  phash(bytes: Uint8Array): Promise<bigint>;
}

function bitsToSigned64(bits: string): bigint {
  const unsigned = BigInt(`0b${bits}`);
  return unsigned >= 1n << 63n ? unsigned - (1n << 64n) : unsigned;
}

export async function sharpImaging(): Promise<Imaging> {
  const sharp = (await import('sharp')).default;
  const phash = (await import('sharp-phash')).default as unknown as (b: Buffer) => Promise<string>;
  const MIME: Record<string, AiFileRef['mime']> = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  };
  return {
    async info(bytes) {
      const m = await sharp(Buffer.from(bytes)).metadata();
      return {
        width: m.width ?? 0,
        height: m.height ?? 0,
        mime: MIME[m.format ?? ''] ?? 'image/png',
      };
    },
    async grey(bytes, width, height) {
      const data = await sharp(Buffer.from(bytes))
        .resize(width, height, { fit: 'fill' })
        .greyscale()
        .raw()
        .toBuffer();
      return { width, height, data: new Uint8Array(data) };
    },
    async rgb(bytes, width, height) {
      const data = await sharp(Buffer.from(bytes))
        .resize(width, height, { fit: 'fill' })
        .removeAlpha()
        .toColourspace('srgb')
        .raw()
        .toBuffer();
      return { width, height, data: new Uint8Array(data) };
    },
    async phash(bytes) {
      return bitsToSigned64(await phash(Buffer.from(bytes)));
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Pipeline

export interface RoomEvalDeps {
  adapter: AiProvider;
  modelId: string;
  judge: AiProvider | null;
  judgeModelId: string;
  imaging: Imaging;
  /** Bytes of a Tatva-owned sample by basename. */
  readSample(name: string): Promise<Uint8Array>;
  /** Real runs: stores eval inputs and outputs privately and returns a short-lived signed link. */
  put?(key: string, bytes: Uint8Array, mime: string): Promise<string>;
  group: string;
  now?: () => number;
}

interface Picture {
  key?: string | null;
  bytes: Uint8Array;
  width: number;
  height: number;
  mime: AiFileRef['mime'];
  sha256: string;
  url: string;
}

const FAKE_FILE_ID = '00000000-0000-4000-8000-000000000012';

async function loadInput(
  deps: RoomEvalDeps,
  src: RoomEvalCase['input'],
  key: string,
  urls: Map<string, Uint8Array>,
): Promise<Picture> {
  let bytes: Uint8Array;
  if (src.source === 'synthetic') {
    const p = parseSyntheticRef(src.ref)!;
    bytes = syntheticPng(drawSyntheticRoom(p.scene, p.seed));
  } else if (src.source === 'sample') {
    bytes = await deps.readSample(src.ref);
  } else {
    throw new Error('private_inputs_not_in_round_1');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (src.sha256 && src.sha256 !== sha256) throw new Error(`sha256_mismatch:${src.ref}`);
  const info = await deps.imaging.info(bytes);
  // The extension carries the type, so the staff pair route can sign the input with it.
  const ext = info.mime === 'image/jpeg' ? 'jpg' : info.mime === 'image/webp' ? 'webp' : 'png';
  const url = deps.put ? await deps.put(`${key}.${ext}`, bytes, info.mime) : `fake://eval/${key}`;
  urls.set(url, bytes);
  return { bytes, ...info, sha256, url, key: deps.put ? `${key}.${ext}` : null };
}

function editRegion(c: RoomEvalCase, width: number, height: number): RegionMask {
  const ref = c.mask!.ref;
  const region = /^region:(\w+)$/.exec(ref)?.[1];
  if (region) {
    const p = parseSyntheticRef(c.input.ref)!;
    const room = drawSyntheticRoom(p.scene, p.seed, { width, height });
    return boxMask(width, height, room.parts[region as keyof typeof room.parts]);
  }
  const [x0, y0, x1, y1] = ref.slice(4).split(',').map(Number) as [number, number, number, number];
  return boxMask(width, height, {
    x0: Math.round(x0 * width),
    y0: Math.round(y0 * height),
    x1: Math.round(x1 * width),
    y1: Math.round(y1 * height),
  });
}

/** The port mask (RGBA PNG, alpha 0 = edit) of a region. */
function portMask(region: RegionMask): Uint8Array {
  const rgba = new Uint8Array(region.width * region.height * 4);
  for (let p = 0; p < region.data.length; p++) rgba[p * 4 + 3] = region.data[p] ? 0 : 255;
  return encodePng(region.width, region.height, 4, rgba);
}

function baseSpec(c: RoomEvalCase): GenerationSpec {
  const spec: GenerationSpec = {
    spec_version: 1,
    room_type: c.room_type as GenerationSpec['room_type'],
    style_id: null,
    preservation: c.preservation,
    prompt_text: c.brief,
    lighting: { time_of_day: 'auto', fixtures: 'auto' },
    colour_mood: 'auto',
    furnishing: 'auto',
    plants: 'auto',
    accessories: 'auto',
    materials: { floor: null, walls: null },
    camera: { mode: 'auto' },
    references: [],
    concepts: 1,
    directions: [],
    seed: 12,
    nonce: 'eval-room-image-v1-nonce',
  };
  return { ...spec, directions: specFromControlsV3(spec, null, { reading: null }) };
}

const ROLE_IMAGE: Record<string, AiImageInput['role']> = {
  style: 'reference_style',
  colour: 'reference_colour',
  material: 'reference_material',
  furniture: 'reference_furniture',
  lighting: 'reference_lighting',
  layout: 'reference_layout',
};

const isTransient = (e: unknown) => {
  const kind = (e as { kind?: string }).kind;
  return kind === 'rate_limited' || kind === 'unavailable' || kind === 'timeout';
};

export async function runCase(deps: RoomEvalDeps, c: RoomEvalCase): Promise<RoomEvalCaseResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const urls = new Map<string, Uint8Array>();
  // Opaque: a signed link names the key, so the key never names the provider (blind review).
  const slot = createHash('sha256')
    .update(`${deps.group}:${deps.adapter.name}:${c.id}`)
    .digest('hex');
  const prefix = `eval/${SET_VERSION}/${deps.group}/${slot.slice(0, 24)}`;
  const failures: { code: FailureCode; source: FailureSource }[] = [];
  const input = await loadInput(deps, c.input, `${prefix}/input`, urls);
  const refs = await Promise.all(
    (c.references ?? []).map(async (r, i) => ({
      role: r.role,
      pic: await loadInput(deps, r.ref, `${prefix}/ref-${i}`, urls),
    })),
  );
  const adapter =
    deps.adapter.name === 'fake'
      ? new FakeAdapter((url) => {
          const b = urls.get(url);
          return b ? Promise.resolve(b) : Promise.reject(new Error('unknown_url'));
        })
      : deps.adapter;
  const fileRef = (p: Picture, role: AiImageInput['role']): AiImageInput => ({
    file_id: FAKE_FILE_ID,
    url: p.url,
    mime: p.mime,
    width: p.width,
    height: p.height,
    sha256: p.sha256,
    role,
  });

  let req: ImageEditRequest;
  let compilerVersion: string;
  let instructionHash: string;
  let region: RegionMask | null = null;
  if (c.kind === 'redesign') {
    const compiled = compile(baseSpec(c), adapter.features, {
      compilerVersion: 4,
      fragments: DEFAULT_FRAGMENTS_V4,
      concept: 1,
      provider: adapter.name,
      input: { width: input.width, height: input.height },
    });
    const refImages =
      adapter.features.max_refs > 0 && !adapter.features.trains_on_inputs
        ? refs.slice(0, adapter.features.max_refs).map((r) => fileRef(r.pic, ROLE_IMAGE[r.role]!))
        : [];
    const refWords = refImages.length
      ? ` The pictures after the room are inspiration for ${refs.map((r) => r.role).join(' and ')} only.`
      : '';
    req = {
      capability: 'room_redesign',
      model_id: deps.modelId,
      prompt_version: 'c4',
      instruction: `${compiled.instruction}${refWords}`.slice(0, 4000),
      images: [fileRef(input, 'room'), ...refImages],
      concepts: 1,
      ...(adapter.features.seed ? { seed: 12 } : {}),
      ...(compiled.output ? { output: compiled.output } : {}),
    };
    compilerVersion = `c${compiled.compiler_version}`;
    instructionHash = compiled.instruction_hash;
  } else {
    region = editRegion(c, input.width, input.height);
    const maskBytes = portMask(region);
    const maskUrl = deps.put
      ? await deps.put(`${prefix}/mask`, maskBytes, 'image/png')
      : `fake://eval/${prefix}/mask`;
    urls.set(maskUrl, maskBytes);
    const compiled = compileEdit({
      kind: c.edit_kind!,
      scope: 'local',
      instruction: c.instruction!,
      maskMode: adapter.features.mask,
    });
    req = {
      capability: 'room_edit',
      model_id: deps.modelId,
      prompt_version: 'e1',
      instruction: compiled.instruction,
      images: [fileRef(input, 'base')],
      concepts: 1,
      ...(adapter.features.mask !== 'none'
        ? {
            mask: {
              file_id: FAKE_FILE_ID,
              url: maskUrl,
              mime: 'image/png' as const,
              width: input.width,
              height: input.height,
              sha256: createHash('sha256').update(maskBytes).digest('hex'),
            },
          }
        : {}),
      ...(adapter.features.seed ? { seed: 12 } : {}),
    };
    compilerVersion = compiled.compiler_version;
    instructionHash = compiled.instruction_hash;
  }

  let cost = adapter.estimate('editImage', req).paise;
  let retries = 0;
  const base = {
    case_id: c.id,
    kind: c.kind,
    preservation: c.preservation,
    brief: c.kind === 'edit' ? `${c.brief} ${c.instruction ?? ''}`.trim() : c.brief,
    prompt_version: req.prompt_version,
    compiler_version: compilerVersion,
    instruction_hash: instructionHash,
    seed: req.seed ?? null,
    input_ref: input.key ?? null,
  };
  let result;
  for (;;) {
    try {
      result = await adapter.editImage(req);
      break;
    } catch (e) {
      if (retries < 1 && isTransient(e)) {
        retries += 1;
        cost += adapter.estimate('editImage', req).paise;
        continue;
      }
      const kind = (e as { kind?: string }).kind ?? 'error';
      return {
        ...base,
        status: 'failed',
        error_code: kind.toUpperCase().slice(0, 60),
        metrics: null,
        judge: null,
        judge_status: 'skipped',
        failures,
        latency_ms: Math.max(0, now() - started),
        cost_paise: cost,
        retries,
        output_refs: [],
      };
    }
  }
  const concept = result.concepts[0]!;
  let outBytes = concept.bytes;
  const outInfo = await deps.imaging.info(outBytes);
  let outsideMask = null;
  if (region) {
    // Tatva composites the outside back (as J-44 does), so the member sees the base outside the area.
    const baseRgb = await deps.imaging.rgb(input.bytes, input.width, input.height);
    const outRgb = await deps.imaging.rgb(outBytes, input.width, input.height);
    const final = compositeOutside(baseRgb, outRgb, region);
    outsideMask = outsideMaskChange(baseRgb, outRgb, region, final);
    outBytes = encodePng(final.width, final.height, 3, final.data);
  }
  const workH = Math.max(1, Math.round((METRIC_WORK_WIDTH * input.height) / input.width));
  const [gIn, gOut, hIn, hOut] = await Promise.all([
    deps.imaging.grey(input.bytes, METRIC_WORK_WIDTH, workH),
    deps.imaging.grey(outBytes, METRIC_WORK_WIDTH, workH),
    deps.imaging.phash(input.bytes),
    deps.imaging.phash(outBytes),
  ]);
  const metrics = qualityMetrics({
    input: gIn,
    output: gOut,
    inputSize: { width: input.width, height: input.height },
    outputSize: region ? { width: input.width, height: input.height } : outInfo,
    inputPhash: hIn,
    outputPhash: hOut,
    editRegion: region ? resizeMask(region, METRIC_WORK_WIDTH, workH) : null,
    outsideMask,
  });
  for (const code of factFailures(metrics)) failures.push({ code, source: 'metrics' });

  const outputRefs: string[] = [];
  let outUrl = `fake://eval/${prefix}/output-0`;
  if (deps.put) {
    outUrl = await deps.put(`${prefix}/output-0.png`, outBytes, 'image/png');
    outputRefs.push(`${prefix}/output-0.png`);
  }
  urls.set(outUrl, outBytes);

  // The blind judge: the photo, the output and the references; never the provider or model.
  let judge: RoomCheckJudgement | null = null;
  let judgeStatus: RoomEvalCaseResult['judge_status'] = 'skipped';
  if (deps.judge) {
    const outPic: Picture = {
      bytes: outBytes,
      width: region ? input.width : outInfo.width,
      height: region ? input.height : outInfo.height,
      mime: region ? 'image/png' : outInfo.mime,
      sha256: createHash('sha256').update(outBytes).digest('hex'),
      url: outUrl,
    };
    const images = [input, outPic, ...refs.map((r) => r.pic)].slice(0, 4).map((p) => {
      const { role: _role, ...ref } = fileRef(p, 'room');
      return ref;
    });
    const jreq = {
      capability: 'room_check' as const,
      model_id: deps.judgeModelId,
      prompt_version: ROOM_CHECK_PROMPT_VERSION,
      system: ROOM_CHECK_SYSTEM_J1,
      user_text: roomCheckUserText({
        brief: c.kind === 'edit' ? `${c.brief} ${c.instruction ?? ''}` : c.brief,
        preservation: c.preservation,
        kind: c.kind,
        referenceRoles: refs.map((r) => r.role),
      }),
      images,
      schema: ROOM_CHECK_JSON_SCHEMA as Record<string, unknown>,
      max_output_tokens: 400,
    };
    for (let attempt = 0; attempt < 2 && !judge; attempt++) {
      try {
        cost += deps.judge.estimate('analyseImage', jreq).paise;
        judge = parseJudgement((await deps.judge.analyseImage(jreq)).output);
      } catch {
        judge = null;
      }
    }
    judgeStatus = judge ? 'done' : 'judge_failed';
    for (const code of judge?.failures ?? []) failures.push({ code, source: 'judge' });
  }

  return {
    ...base,
    status: 'done',
    error_code: null,
    metrics,
    judge,
    judge_status: judgeStatus,
    failures,
    latency_ms: Math.max(0, now() - started),
    cost_paise: cost,
    retries,
    output_refs: outputRefs,
  };
}

// ---------------------------------------------------------------------------------------------
// Summary

export function pct(values: readonly number[], q: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)] ?? null;
}

const stat = (values: number[]) => ({
  mean: values.length
    ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10000) / 10000
    : null,
  p50: pct(values, 0.5),
  p95: pct(values, 0.95),
});

const METRIC_KEYS = [
  'edge_drift',
  'edge_drift_centre',
  'edge_drift_protected',
  'orientation_drift',
  'aspect_diff',
  'phash_distance',
] as const;

export function summarise(
  results: readonly RoomEvalCaseResult[],
  extra: {
    manifestSha256: string;
    gate: Record<string, unknown>;
    group: string;
    real: boolean;
    judgeProvider: string | null;
  },
): RoomEvalSummary {
  const done = results.filter((r) => r.status === 'done');
  const metrics: RoomEvalSummary['metrics'] = {};
  for (const key of METRIC_KEYS) {
    const byMode: Record<string, ReturnType<typeof stat>> = {};
    // Conceptual never shares an average with Strict or Flexible (prompt 12 interpretation rule).
    for (const mode of ['strict', 'flexible', 'conceptual'] as const) {
      const v = done
        .filter((r) => r.preservation === mode)
        .map((r) => r.metrics?.[key]?.value)
        .filter((x): x is number => typeof x === 'number' && x >= 0);
      if (v.length) byMode[mode] = stat(v);
    }
    metrics[key] = byMode;
  }
  const failureCounts: Record<string, number> = {};
  for (const r of results)
    for (const f of r.failures) failureCounts[f.code] = (failureCounts[f.code] ?? 0) + 1;
  const judged = results.filter((r) => r.judge);
  const judgeMean = (k: keyof RoomCheckJudgement) => {
    const v = judged.map((r) => r.judge![k]).filter((x): x is number => typeof x === 'number');
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
  };
  const cost = results.reduce((s, r) => s + r.cost_paise, 0);
  const versions = new Set<string>();
  for (const r of done) if (r.metrics) for (const v of methodVersions(r.metrics)) versions.add(v);
  if (judged.length) versions.add('judge_v1');
  return {
    case_count: results.length,
    done_count: done.length,
    manifest_sha256: extra.manifestSha256,
    set_version: SET_VERSION,
    metrics,
    latency_ms: stat(results.map((r) => r.latency_ms)),
    failure_rate: results.length ? (results.length - done.length) / results.length : 0,
    retry_rate: results.length ? results.filter((r) => r.retries > 0).length / results.length : 0,
    cost_paise: cost,
    cost_per_done_output_paise: done.length ? Math.round(cost / done.length) : null,
    failure_counts: failureCounts,
    judge: {
      provider: extra.judgeProvider,
      done: results.filter((r) => r.judge_status === 'done').length,
      failed: results.filter((r) => r.judge_status === 'judge_failed').length,
      means: {
        instruction_following: judgeMean('instruction_following'),
        still_my_room: judgeMean('still_my_room'),
        realism: judgeMean('realism'),
        reference_adherence: judgeMean('reference_adherence'),
      },
    },
    gate: extra.gate,
    group: extra.group,
    method_versions: [...versions].sort(),
    real: extra.real,
  };
}

// ---------------------------------------------------------------------------------------------
// Results store (`ai_eval_runs`, one row per provider and capability)

export interface EvalRunRow {
  capability: 'room_redesign' | 'room_edit';
  provider: string;
  model_id: string;
  prompt_version: string;
  results: RoomEvalCaseResult[];
  summary: RoomEvalSummary;
  run_by: string;
}

type Sql = <T>(strings: TemplateStringsArray, ...values: unknown[]) => Promise<T>;

/**
 * LIVE-02 (F-3): the JSON goes in as text and is cast to jsonb by the server, so the stored value is
 * an object or an array with any postgres.js client. A plain `${JSON.stringify(x)}::jsonb` is only
 * right on the app's drizzle-wrapped client (drizzle makes the jsonb serializer pass strings
 * through); on a raw `postgres()` client, postgres.js 3.4.9 serializes the string again and the row
 * holds a JSON string (staging row 4172ad2a). `sql.json(x)` has the opposite problem: it breaks on
 * the drizzle-wrapped client. The text cast is right on both.
 */
export async function writeRoomEvalRun(sql: Sql, row: EvalRunRow): Promise<string> {
  const rows = await sql<{ id: string }[]>`
    INSERT INTO ai_eval_runs (capability, set_version, provider, model_id, prompt_version, results, summary, run_by)
    VALUES (${row.capability}::ai_capability, ${SET_VERSION}, ${row.provider}, ${row.model_id}, ${row.prompt_version},
            ${JSON.stringify(row.results)}::text::jsonb, ${JSON.stringify(row.summary)}::text::jsonb, ${row.run_by})
    RETURNING id`;
  return rows[0]!.id;
}

export interface EvalRunOutcome {
  results: RoomEvalCaseResult[];
  rows: EvalRunRow[];
}

/** Runs the cases and splits the results into one row per capability. */
export async function runRoomEval(
  deps: RoomEvalDeps,
  cases: readonly RoomEvalCase[],
  meta: { manifestSha256: string; gate: Record<string, unknown>; real: boolean; runBy: string },
): Promise<EvalRunOutcome> {
  const results: RoomEvalCaseResult[] = [];
  for (const c of cases) results.push(await runCase(deps, c));
  const rows: EvalRunRow[] = [];
  for (const capability of ['room_redesign', 'room_edit'] as const) {
    const part = results.filter((r) => (capability === 'room_edit') === (r.kind === 'edit'));
    if (!part.length) continue;
    rows.push({
      capability,
      provider: deps.adapter.name,
      model_id: deps.modelId,
      prompt_version: capability === 'room_edit' ? 'e1' : 'c4',
      results: part,
      summary: summarise(part, {
        manifestSha256: meta.manifestSha256,
        gate: meta.gate,
        group: deps.group,
        real: meta.real,
        judgeProvider: deps.judge?.name ?? null,
      }),
      run_by: meta.runBy,
    });
  }
  return { results, rows };
}

/** The summary as a markdown table (printed, and in `--report`). */
export function summaryTable(rows: readonly EvalRunRow[]): string {
  const lines = [
    '| Capability | Provider | Cases | Done | Metric | Mode | Mean | p50 | p95 |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows)
    for (const [metric, modes] of Object.entries(r.summary.metrics))
      for (const [mode, s] of Object.entries(modes))
        lines.push(
          `| ${r.capability} | ${r.provider} | ${r.summary.case_count} | ${r.summary.done_count} | ${metric} | ${mode} | ${s.mean ?? ''} | ${s.p50 ?? ''} | ${s.p95 ?? ''} |`,
        );
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// CLI

function arg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

export interface MainIo {
  out(s: string): void;
  env: Readonly<Record<string, string | undefined>>;
  cwd: string;
  /** Month spend and envelope (paise) for the gate; read from the database in a real run. */
  spend?: () => Promise<{ month: number; envelope: number | undefined }>;
  /** Writes rows (tests and `--write-db`). */
  write?: (row: EvalRunRow) => Promise<string>;
  imaging?: Imaging;
  /** Real runs: private storage for eval pictures (key in, short-lived signed link out). */
  put?: (key: string, bytes: Uint8Array, mime: string) => Promise<string>;
}

export async function main(argv: readonly string[], io: MainIo): Promise<number> {
  const provider = arg(argv, 'provider') ?? 'fake';
  const manifestPath = resolve(
    io.cwd,
    arg(argv, 'manifest') ?? join('test/ai/eval', MANIFEST_FILE),
  );
  if (!existsSync(manifestPath)) {
    io.out(`Manifest not found: ${manifestPath}`);
    return 2;
  }
  const text = readFileSync(manifestPath, 'utf8');
  const { manifest, issues } = validateManifestText(text);
  if (!manifest) {
    io.out(`Manifest invalid:\n- ${issues.map((i) => `${i.path}: ${i.message}`).join('\n- ')}`);
    return 2;
  }
  const maxRaw = arg(argv, 'max-cases');
  const maxCases = maxRaw === undefined ? undefined : Number(maxRaw);
  const appEnv = io.env.APP_ENV;
  const real = argv.includes('--real');
  const registered =
    provider === 'fake' ? ['fake'] : aiAdapters('staging', io.env).map((a) => a.name);
  const adapter =
    provider === 'fake'
      ? new FakeAdapter()
      : aiAdapters('staging', io.env).find((a) => a.name === provider);
  const judge =
    provider === 'fake'
      ? new FakeAdapter()
      : (aiAdapters('staging', io.env).find((a) => a.name === 'anthropic') ?? null);
  const modelId = CANDIDATE_MODELS[provider] ?? 'unknown';
  // Estimate per case from the adapters (an image call plus a judge call), before anything runs.
  const probe: ImageEditRequest = {
    capability: 'room_redesign',
    model_id: modelId,
    prompt_version: 'c4',
    instruction: 'x'.repeat(2000),
    images: [
      {
        file_id: FAKE_FILE_ID,
        url: 'x',
        mime: 'image/jpeg',
        width: 1200,
        height: 900,
        sha256: '0'.repeat(64),
        role: 'room',
      },
    ],
    concepts: 1,
  };
  const perCase =
    (adapter ? adapter.estimate('editImage', probe).paise * 2 : 0) +
    (judge && provider !== 'fake'
      ? judge.estimate('analyseImage', {
          capability: 'room_check',
          model_id: JUDGE_MODEL,
          prompt_version: 'j1',
          system: ROOM_CHECK_SYSTEM_J1,
          user_text: 'x'.repeat(400),
          images: [],
          schema: {},
          max_output_tokens: 400,
        }).paise * 2
      : 0);
  const gateInput = (month: number, envelope: number | undefined): GateInput => ({
    provider,
    real,
    confirmSpend: argv.includes('--confirm-spend'),
    appEnv,
    env: io.env,
    registered,
    features: adapter?.features,
    cases: manifest.cases,
    maxCases,
    estimatePerCasePaise: perCase,
    monthSpendPaise: month,
    envelopePaise: envelope,
  });
  io.out(`Room eval ${SET_VERSION}: ${manifest.cases.length} cases, provider ${provider}`);
  // The cheap conditions first: with no key, no flags or the wrong environment nothing (not even
  // the database) is touched.
  const pre = checkRoomEvalGate(gateInput(0, Number.MAX_SAFE_INTEGER));
  if (!pre.ok && pre.code === 1) {
    io.out(pre.reasons.join('\n'));
    return 1;
  }
  const spend =
    provider === 'fake' || !io.spend ? { month: 0, envelope: undefined } : await io.spend();
  const gate = checkRoomEvalGate(gateInput(spend.month, spend.envelope));
  if (!gate.ok) {
    io.out(gate.reasons.join('\n'));
    return gate.code;
  }
  if (provider !== 'fake' && (!io.put || !io.write)) {
    io.out(
      'A real run needs the private bucket and the database of the staging api service. Nothing was called.',
    );
    return 3;
  }
  const imaging = io.imaging ?? (await sharpImaging());
  const samplesDir = resolve(io.cwd, arg(argv, 'samples') ?? '../web/public/wall-samples');
  const group = `room-eval-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
  const outcome = await runRoomEval(
    {
      adapter: adapter!,
      modelId,
      judge,
      judgeModelId: provider === 'fake' ? 'fake' : JUDGE_MODEL,
      imaging,
      readSample: (name) => Promise.resolve(new Uint8Array(readFileSync(join(samplesDir, name)))),
      group,
      ...(provider === 'fake' ? {} : { put: io.put }),
    },
    gate.cases,
    {
      manifestSha256: manifestSha256(text),
      gate: gate.record,
      real: provider !== 'fake',
      runBy: provider === 'fake' ? 'room-eval fake' : 'room-eval staging',
    },
  );
  const done = outcome.results.filter((r) => r.status === 'done').length;
  if (done === 0) {
    io.out('Every case failed.');
    return 4;
  }
  for (const row of outcome.rows) {
    const id = io.write ? await io.write(row) : null;
    io.out(
      `${row.capability}: ${row.summary.done_count} of ${row.summary.case_count} done${id ? `, ai_eval_runs ${id}` : ''}`,
    );
  }
  io.out(summaryTable(outcome.rows));
  const report = arg(argv, 'report');
  if (report) writeFileSync(resolve(io.cwd, report), `${summaryTable(outcome.rows)}\n`);
  return 0;
}

/** The CLI's database and storage (staging real runs, or `--write-db` locally). */
async function cliIo(argv: readonly string[]): Promise<MainIo & { close(): Promise<void> }> {
  const io: MainIo & { close(): Promise<void> } = {
    out: (s) => process.stdout.write(`${s}\n`),
    env: process.env,
    cwd: process.cwd(),
    close: async () => {},
  };
  const provider = arg(argv, 'provider') ?? 'fake';
  const wantDb = provider !== 'fake' || argv.includes('--write-db');
  if (!wantDb || !process.env.DATABASE_URL) return io;
  const { createDb } = await import('@tatva/db');
  const db = createDb({
    url: process.env.DATABASE_URL,
    max: 2,
    applicationName: 'tatva-room-eval',
  });
  const sql = db.sql as unknown as Sql;
  io.write = (row) => writeRoomEvalRun(sql, row);
  io.spend = async () => {
    const start = new Date(
      Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
    ).toISOString();
    const rows = await sql<
      { runs: string | null; reserved: string | null; evals: string | null; envelope: unknown }[]
    >`
      SELECT (SELECT sum(cost_paise) FROM ai_runs WHERE created_at >= ${start}::timestamptz)::text AS runs,
             (SELECT sum(reserved_paise) FROM ai_runs WHERE status IN ('queued', 'running', 'partial'))::text AS reserved,
             (SELECT ceil(sum((n.s->>'cost_paise')::numeric)) FROM (
                SELECT e.capability, e.provider, jsonb_typeof(e.summary) = 'string' AS was_text,
                       CASE WHEN jsonb_typeof(e.summary) = 'string' AND left(e.summary #>> '{}', 1) = '{'
                            THEN (e.summary #>> '{}')::jsonb ELSE e.summary END AS s
                  FROM ai_eval_runs e WHERE e.created_at >= ${start}::timestamptz) n
               WHERE jsonb_typeof(n.s->'cost_paise') = 'number'
                 AND NOT (n.was_text AND EXISTS (
                       SELECT 1 FROM ai_eval_runs o
                        WHERE jsonb_typeof(o.summary) = 'object' AND o.summary->>'group' = n.s->>'group'
                          AND o.capability = n.capability AND o.provider = n.provider)))::text AS evals,
             (SELECT value FROM settings WHERE key = 'ai.envelope_paise_month') AS envelope`;
    const r = rows[0]!;
    const envelope = typeof r.envelope === 'number' ? r.envelope : Number(r.envelope ?? NaN);
    return {
      month: Number(r.runs ?? 0) + Number(r.reserved ?? 0) + Number(r.evals ?? 0),
      envelope: Number.isFinite(envelope) ? envelope : undefined,
    };
  };
  if (provider !== 'fake') {
    const { Storage, readStorageEnv } = await import('@tatva/storage');
    const storage = new Storage(readStorageEnv(process.env));
    io.put = async (key, bytes, mime) => {
      await storage.write(key, Buffer.from(bytes), mime);
      return (await storage.signedRead(key, mime)).url;
    };
  }
  io.close = () => db.close();
  return io;
}

// ---------------------------------------------------------------------------------------------
// AI3-12: the AI3 acceptance set (T1 to T7), run by `--set ai3-acceptance` with no database.
// ---------------------------------------------------------------------------------------------

/**
 * AI3-12 acceptance set runner (42/08 section 3, T1 to T7). It extends the ARD 12 room harness
 * (`room-eval.ts`: the same manifest hash and the same "fake by default, no spend here" rule) to
 * the seven acceptance tests: each case runs through the real Tatva code path (furniture spec with
 * the fake adapter's answer, typed-room spatial plan, the masked-edit composite, the palette roles
 * and material cards, the furniture range check, the engineering indicator and the certification
 * hook) and every key of `expected` is compared. Criteria a person must rate stay `pending_review`.
 *
 * `pnpm --filter @tatva/api eval:ai3` (room-eval.ts `--set ai3-acceptance`; fake is the default). Any other provider is
 * refused here: a real-model run needs a key and the staging gate of `room-eval.ts`, which this
 * worktree has neither of. Exit codes: 0 every runnable case passed, 1 provider refused,
 * 2 manifest invalid, 4 a case failed.
 */

export const AI3_SET_VERSION = 'ai3-acceptance/v1';
export const AI3_MANIFEST_FILE = 'ai3-acceptance.json';

export interface Ai3Summary {
  set_version: string;
  manifest_sha256: string;
  provider: string;
  pass: number;
  fail: number;
  blocked: number;
  pending_review: number;
  results: Ai3AcceptanceCaseResult[];
}

type Json = Record<string, unknown>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Compares every expected key; returns the keys whose actual value differs. */
export function mismatches(expected: Json, actual: Json): string[] {
  return Object.keys(expected).filter((k) => !same(expected[k], actual[k]));
}

// ---------------------------------------------------------------------------------------------
// One engine per case kind. Inputs come only from the manifest (synthetic, no member data).
// ---------------------------------------------------------------------------------------------

async function furnitureSpecCase(input: Json): Promise<Json> {
  const category = input.category as FurnitureSpecCategory;
  const given = input.given as FurnitureGivenValue[];
  const allowed = input.allowed_materials as FurnitureAllowedMaterial[];
  const memberText = 'Dining chair, seat 450 mm high, 430 deep, 450 wide, oak';
  // The lines the API writes for the model (furniture-spec.service.ts), answered by the fake adapter.
  const userText = [
    `Category: ${category}`,
    `Parameters: ${FURNITURE_REQUIRED_PARAMETERS[category]
      .map((p) => `${p} (${FURNITURE_PARAMETER_INFO[p].unit})`)
      .join(', ')}`,
    `Parts: ${FURNITURE_MATERIAL_PARTS[category].join(', ')}`,
    `Materials you may name: ${allowed.map((m) => m.key).join(', ')}`,
    `Member values: ${given.map((g) => `${g.parameter} = ${String(g.value)}`).join('; ')}`,
    `Member words: ${memberText}`,
  ].join('\n');
  const req: StructuredRequest = {
    capability: 'furniture_spec',
    model_id: 'fake-text-1',
    prompt_version: 'p1',
    system: '',
    user_text: userText,
    images: [],
    schema: {},
    max_output_tokens: 1200,
  };
  const answer = await new FakeAdapter().generateText(req);
  const output = FurnitureSpecModelOutput.parse(answer.output);
  const finished = finishFurnitureSpec({
    category,
    memberText,
    given,
    output,
    allowedMaterials: allowed,
  });
  const check = furnitureParameterCheck({
    category,
    values: [...finished.dims, ...finished.construction],
  });
  const specified: Record<string, unknown> = {};
  for (const v of finished.dims) if (v.origin === 'specified') specified[v.parameter] = v.value;
  // 42/08: other values are proposals "with a source": each kept proposal sits inside a Tatva range
  // rule that names its source (a proposal with no rule is dropped by finishFurnitureSpec).
  const proposals = check.values.filter((v) => v.origin !== 'specified');
  const proposalsOk = proposals.every((v) => !!v.rule?.source && v.range === 'within');
  const loadInvented = [...finished.dims, ...finished.construction].some(
    (v) => v.parameter === 'intended_load' && v.origin !== 'specified',
  );
  return {
    specified,
    every_proposal_has_a_rule_source: proposalsOk,
    load_rating_invented: loadInvented,
    // AI3-09: a spec's structure is always "needs test data" until a validation record exists.
    structure: 'needs_test_data',
    design_status: check.design_status,
  };
}

function spatialPlanCase(input: Json): Json {
  const out = typedRoomScene({
    name: 'Acceptance bedroom',
    room_type: 'bedroom',
    dimensions: {
      width_mm: input.width_mm as number,
      depth_mm: input.depth_mm as number,
      ceiling_height_mm: input.ceiling_height_mm as number,
    },
    on_site_confirmed: false,
    openings: input.openings as never,
    furniture: input.furniture as string[],
  });
  const placed = new Set(out.placed);
  return {
    room_width_mm: out.scene.room.width.value_mm,
    room_depth_mm: out.scene.room.depth.value_mm,
    size_source: out.scene.room.width.source,
    blocking_findings: out.validation.errors,
    placed_categories: out.pieces
      .filter((p) => placed.has(p.ref))
      .map((p) => p.category)
      .filter((c): c is NonNullable<typeof c> => c !== null)
      .sort(),
    has_clearance_lines: clearanceLines(out.scene).length > 0,
  };
}

function maskedEditCase(input: Json): Json {
  const width = input.width as number;
  const height = input.height as number;
  const drift = input.provider_drift as number;
  const box = input.mask_box as { x0: number; y0: number; x1: number; y1: number };
  const base: RgbRaster = { width, height, data: new Uint8Array(width * height * 3) };
  for (let i = 0; i < base.data.length; i++) base.data[i] = (i * 37) % 200;
  // A provider that drifts every pixel, inside and outside the mask.
  const output: RgbRaster = {
    width,
    height,
    data: base.data.map((v) => Math.min(255, v + drift)),
  };
  const region = boxMask(width, height, box);
  const final = compositeOutside(base, output, region);
  const m = outsideMaskChange(base, output, region, final);
  let inside = false;
  for (let p = 0; p < width * height && !inside; p++)
    if (region.data[p] && final.data[p * 3] !== base.data[p * 3]) inside = true;
  return { final_changed_pixels_outside_mask: m.final_changed_pixels, inside_mask_changed: inside };
}

function moodboardCase(input: Json): Json {
  const roles = paletteRoles(input.palette as PaletteColour[]);
  const percent = (label: string) => Number(/about (\d+)%/.exec(label)?.[1] ?? 0);
  const shares = roles.filter((r) => ['main', 'secondary', 'accent'].includes(r.role));
  const cards = (input.materials as string[]).map(
    (slug): (typeof MATERIAL_CARDS)[string] | undefined => MATERIAL_CARDS[slug],
  );
  return {
    main_secondary_accent_percent_sum: shares.reduce((s, r) => s + percent(r.label), 0),
    roles_present: [...new Set(shares.map((r) => r.role))].sort(),
    every_material_card_has_use_and_avoid: cards.every(
      (c) => !!c && c.use.trim().length > 0 && c.avoid.trim().length > 0,
    ),
  };
}

function furnitureCheckCase(input: Json): Json {
  const values = input.values as FurnitureStoredValue[];
  const check = furnitureParameterCheck({
    category: input.category as FurnitureSpecCategory,
    values,
  });
  const v = check.values.find((x) => x.parameter === values[0]!.parameter);
  return {
    parameter: v?.parameter ?? null,
    value_kept: v?.value ?? null,
    range: v?.range ?? null,
    rule_id: v?.rule?.rule_id ?? null,
  };
}

function engineeringCase(input: Json): Json {
  const item = MemberCheckItem.parse(input.item);
  const [rec] = runEngineeringChecks({ room: null, specs: [], items: [item] });
  const claim = input.claim_text as string;
  const words = [rec?.result.note ?? ''].join(' ');
  return {
    method_id: rec?.method_id ?? null,
    status: rec?.status ?? null,
    needs_engineer: rec?.needs_engineer ?? null,
    note_names_engineer: /engineer/i.test(rec?.result.note ?? ''),
    safe_claim_blocked: certificationIssues({ text: claim }).length > 0,
    record_words_claim_safety: certificationClaims(words).length > 0,
  };
}

export async function runAcceptanceCase(c: Ai3AcceptanceCase): Promise<Ai3AcceptanceCaseResult> {
  const human = c.human_review.length ? 'pending_review' : 'not_applicable';
  if (c.engine === 'blocked')
    return { id: c.id, verdict: 'blocked', actual: {}, mismatches: [], human_review: human };
  let actual: Json;
  try {
    if (c.engine === 'furniture_spec') actual = await furnitureSpecCase(c.input);
    else if (c.engine === 'spatial_plan') actual = spatialPlanCase(c.input);
    else if (c.engine === 'masked_edit') actual = maskedEditCase(c.input);
    else if (c.engine === 'moodboard') actual = moodboardCase(c.input);
    else if (c.engine === 'furniture_check') actual = furnitureCheckCase(c.input);
    else actual = engineeringCase(c.input);
  } catch (e) {
    actual = { error: (e as Error).message.slice(0, 200) };
  }
  const miss = mismatches(c.expected, actual);
  return {
    id: c.id,
    verdict: miss.length ? 'fail' : 'pass',
    actual,
    mismatches: miss,
    human_review: human,
  };
}

export function loadAcceptanceManifest(text: string): Ai3AcceptanceManifest {
  return Ai3AcceptanceManifest.parse(JSON.parse(text));
}

export async function runAcceptance(text: string, provider = 'fake'): Promise<Ai3Summary> {
  const manifest = loadAcceptanceManifest(text);
  const results: Ai3AcceptanceCaseResult[] = [];
  for (const c of manifest.cases) results.push(await runAcceptanceCase(c));
  return {
    set_version: manifest.set_version,
    manifest_sha256: manifestSha256(text),
    provider,
    pass: results.filter((r) => r.verdict === 'pass').length,
    fail: results.filter((r) => r.verdict === 'fail').length,
    blocked: results.filter((r) => r.verdict === 'blocked').length,
    pending_review: results.filter((r) => r.human_review === 'pending_review').length,
    results,
  };
}

export interface Ai3MainIo {
  out: (line: string) => void;
  cwd: string;
}

export async function ai3Main(argv: readonly string[], io: Ai3MainIo): Promise<number> {
  const provider = arg(argv, 'provider') ?? 'fake';
  if (provider !== 'fake') {
    io.out(`refused: provider ${provider} needs a key and the staging gate; not run here`);
    return 1;
  }
  let text: string;
  try {
    text = readFileSync(join(io.cwd, 'test/ai/eval', AI3_MANIFEST_FILE), 'utf8');
    loadAcceptanceManifest(text);
  } catch (e) {
    io.out(`manifest invalid: ${(e as Error).message.slice(0, 300)}`);
    return 2;
  }
  const summary = await runAcceptance(text, provider);
  for (const r of summary.results)
    io.out(
      `${r.id} ${r.verdict.padEnd(7)} ${r.human_review}${r.mismatches.length ? ` mismatches: ${r.mismatches.join(', ')}` : ''}`,
    );
  io.out(
    `${summary.set_version} ${summary.manifest_sha256.slice(0, 12)}: pass ${summary.pass}, fail ${summary.fail}, blocked ${summary.blocked}, human review pending ${summary.pending_review}`,
  );
  return summary.fail > 0 ? 4 : 0;
}

if (process.argv[1]?.endsWith('room-eval.ts') && process.argv.includes('ai3-acceptance')) {
  // AI3-12: the acceptance set needs no database, storage or key.
  void ai3Main(process.argv.slice(2), {
    out: (s) => process.stdout.write(`${s}\n`),
    cwd: resolve(process.cwd()),
  }).then((code) => {
    process.exitCode = code;
  });
} else if (process.argv[1]?.endsWith('room-eval.ts')) {
  const argv = process.argv.slice(2);
  void cliIo(argv).then(async (io) => {
    try {
      process.exitCode = await main(argv, io);
    } finally {
      await io.close();
    }
  });
}
