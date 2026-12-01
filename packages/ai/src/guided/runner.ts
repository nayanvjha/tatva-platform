import {
  AiProviderError,
  type AiProvider,
  type ImageConcept,
  type ImageResult,
} from '@tatva/contracts';
import {
  LINE_ALIGN_ANGLE_DEG,
  LINE_ALIGN_KINDS,
  LINE_ALIGN_METHOD,
  LINE_ALIGN_TOLERANCE_PX,
  SHIFT_FACTOR,
  lineAlignment,
  rasteriseLines,
  type KindAlignment,
} from '../image-metrics/line-alignment';
import { rgbaToRgb, rgbToGrey, type GreyRaster } from '../image-metrics/raster';
import { decodePng } from '../png';
import { ARMS, armInstruction, type ArmId, type GuideRoom } from './arms';
import { GUIDE_LONG_EDGE, guideImage, toWorkWidth, type GuideImage } from './guide-image';
import { guidedImageSwitch, guidedRequest, unguidedRequest, type ArmCall } from './request';

/**
 * IE-M5 step 2: the arm runner. For each benchmark room it makes the guide image, runs each arm
 * (A, B, C, E, F; D is reported as skipped) on one image adapter, and scores every picture with
 * `lineAlignment` against the plan's visible-line drawing: per kind the recall, the shifted-reference
 * chance baseline and the number of line points. It also scores the drawing itself (the control,
 * which should be close to 1). There is NO pass mark: step 4's agreed share is the founder's
 * decision. Rooms are run whole (every arm of a room, or none), so arms stay paired per room.
 *
 * Spend: before each room the runner adds up `provider.estimate()` for every call of that room and
 * stops, without calling, if the total would pass `max_paise`. Spend is the adapters' estimate from
 * their price pages; the provider's invoice is the record. A run against anything but the fake
 * adapter needs `real: true` and a `max_paise` inside the Rs 15,000 envelope.
 */

/** The founder's approved envelope for real test spend: Rs 15,000. */
export const IE_M5_ENVELOPE_PAISE = 1_500_000;
export const IE_M5_REPORT_VERSION = 'ie-m5-arms.v1';
export const PASS_MARK_NOTE =
  "No pass mark. IE-M5 step 4's agreed share of passing runs is a founder decision; these are the numbers only.";

export interface ArmRunOptions {
  provider: AiProvider;
  model_id: string;
  rooms: readonly GuideRoom[];
  /** Default: every arm. D is always reported as skipped. */
  arms?: readonly ArmId[];
  /** Pictures per room and arm (default 1). */
  samples?: number;
  /** Must be true for any adapter but the fake. */
  real?: boolean;
  /** Spend cap in paise; required with `real`, and never above the envelope. */
  max_paise?: number;
  /** For the guided switch (`TATVA_IE_GUIDED_IMAGE`, `APP_ENV`). */
  env: Readonly<Record<string, string | undefined>>;
  /** The runner puts each room's guide bytes here by sha256 (pass the map given to `guideFetch`). */
  guides?: Map<string, Uint8Array>;
  /** Picture decoder; default PNG only (8-bit). Return null when the bytes cannot be read. */
  decode?: (c: ImageConcept) => GreyRaster | null | Promise<GreyRaster | null>;
  /** Called with each returned picture (for saving it beside the report). */
  onPicture?: (info: { room_id: string; arm: ArmId; index: number; concept: ImageConcept }) => void;
  long_edge?: number;
  set?: string;
  label?: string;
  generated_at?: string;
}

export type KindScores = Record<string, KindAlignment | null>;

export interface PictureResult {
  index: number;
  status: 'scored' | 'not_scored' | 'error';
  /** Why a picture was not scored, or the error kind (never provider text). */
  reason?: string;
  notes: string[];
  model_id?: string;
  width?: number;
  height?: number;
  kinds?: KindScores;
}

export interface ArmRow {
  arm: ArmId;
  status: 'run' | 'skipped' | 'not_run_cap';
  reason?: string;
  op?: ArmCall['op'];
  prompt_version?: string;
  model_id: string;
  /** Estimated cost of this room's calls for the arm, in paise. */
  cost_paise: number;
  pictures_requested: number;
  pictures_scored: number;
  /** Per kind, the mean over scored pictures (within this room and arm only). */
  kinds: Record<string, { samples: number; recall: number; shifted_recall: number } | null>;
  pictures: PictureResult[];
}

export interface RoomReport {
  id: string;
  room_class: string;
  guide_sha256: string;
  guide_width: number;
  guide_height: number;
  /** The drawing scored against itself: what a picture that keeps every line would get. */
  control: KindScores;
  rows: ArmRow[];
}

export interface ArmReport {
  version: string;
  set: string;
  label: string;
  generated_at: string;
  mode: 'fake' | 'real';
  provider: string;
  model_id: string;
  aspect: string;
  guide_size: { width_px: number; height_px: number };
  samples_per_cell: number;
  method: { version: string; tolerance_px: number; angle_deg: number; kinds: string[] };
  pass_mark: null;
  pass_mark_note: string;
  guided_switch: string;
  cap_paise: number | null;
  spent_paise_estimate: number;
  spend_basis: string;
  stopped_by_cap: boolean;
  arms: { id: ArmId; label: string; status: 'run' | 'skipped'; reason?: string }[];
  rooms: RoomReport[];
}

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Default decoder: 8-bit PNG to grey; anything else is not read (no image library here). */
export function decodeConceptGrey(c: ImageConcept): GreyRaster | null {
  if (c.mime !== 'image/png') return null;
  try {
    const d = decodePng(c.bytes);
    return rgbToGrey(rgbaToRgb(d.width, d.height, d.rgba));
  } catch {
    return null;
  }
}

/** Scores one picture against a guide drawing (at the 256 px work width). */
export function scorePicture(
  guide: GuideImage,
  grey: GreyRaster,
): { ok: true; kinds: KindScores } | { ok: false; reason: string } {
  const want = guide.drawing.width_px / guide.drawing.height_px;
  const got = grey.width / grey.height;
  if (Math.abs(got - want) > 0.01 * want)
    return { ok: false, reason: `aspect_mismatch:${grey.width}x${grey.height}` };
  const pic = toWorkWidth(grey);
  const a = lineAlignment(guide.drawing.lines, pic, {
    reference_width_px: guide.drawing.width_px,
    reference_height_px: guide.drawing.height_px,
  });
  return { ok: true, kinds: a.kinds };
}

function meanKinds(pictures: PictureResult[]): ArmRow['kinds'] {
  const out: ArmRow['kinds'] = {};
  for (const kind of LINE_ALIGN_KINDS) {
    const vals = pictures
      .filter((p) => p.status === 'scored')
      .map((p) => p.kinds?.[kind])
      .filter((v): v is KindAlignment => !!v);
    out[kind] = vals.length
      ? {
          samples: vals[0]!.samples,
          recall: round4(vals.reduce((s, v) => s + v.recall, 0) / vals.length),
          shifted_recall: round4(vals.reduce((s, v) => s + v.shifted_recall, 0) / vals.length),
        }
      : null;
  }
  return out;
}

async function call(provider: AiProvider, c: ArmCall): Promise<ImageResult> {
  if (c.op === 'generateImage') {
    if (!provider.generateImage || !provider.features.ops.includes('generateImage'))
      throw new AiProviderError('refused', 'unsupported_operation');
    return provider.generateImage(c.req);
  }
  return provider.editImage(c.req);
}

/** Runs the arms on the rooms and returns the report (see the file comment). */
export async function runArms(opts: ArmRunOptions): Promise<ArmReport> {
  const { provider } = opts;
  const isFake = provider.name === 'fake';
  if (!isFake && !opts.real) throw new Error('real_flag_required');
  if (opts.real && opts.max_paise === undefined) throw new Error('max_paise_required');
  if (opts.max_paise !== undefined) {
    if (!Number.isInteger(opts.max_paise) || opts.max_paise < 0)
      throw new Error('max_paise_invalid');
    if (opts.max_paise > IE_M5_ENVELOPE_PAISE) throw new Error('max_paise_over_envelope');
  }
  const samples = opts.samples ?? 1;
  if (!Number.isInteger(samples) || samples < 1 || samples > 8) throw new Error('samples_invalid');
  const longEdge = opts.long_edge ?? GUIDE_LONG_EDGE;
  const decode = opts.decode ?? decodeConceptGrey;
  const wanted = new Set(opts.arms ?? ARMS.map((a) => a.id));
  const sw = guidedImageSwitch(opts.env);
  const armList = ARMS.filter((a) => wanted.has(a.id)).map((a) => {
    if (a.skipped) return { spec: a, skip: a.skipped };
    if (a.guide && !sw.on) return { spec: a, skip: `guided_image_off:${sw.reason}` };
    return { spec: a, skip: undefined as string | undefined };
  });

  let spent = 0;
  let stopped = false;
  let aspect = '';
  let size = { width_px: 0, height_px: 0 };
  const rooms: RoomReport[] = [];
  for (const room of opts.rooms) {
    const guide = guideImage(room.draw, provider.features, { longEdge });
    aspect = guide.aspect;
    size = { width_px: guide.width, height_px: guide.height };
    opts.guides?.set(guide.sha256, guide.png);
    const control = scorePicture(
      guide,
      rasteriseLines(guide.drawing.lines, guide.width, guide.height),
    );
    const plan = armList.map(({ spec, skip }) => {
      if (skip) return { spec, skip, call: null as ArmCall | null };
      const instruction = armInstruction(spec, room);
      const c = spec.guide
        ? guidedRequest(sw, { model_id: opts.model_id, instruction, guide, long_edge: longEdge })
        : unguidedRequest({
            model_id: opts.model_id,
            instruction,
            aspect: guide.aspect,
            long_edge: longEdge,
          });
      return { spec, skip, call: c };
    });
    const costOf = (c: ArmCall) => provider.estimate(c.op, c.req).paise * samples;
    const roomCost = plan.reduce((s, p) => s + (p.call ? costOf(p.call) : 0), 0);
    if (stopped || (opts.max_paise !== undefined && spent + roomCost > opts.max_paise))
      stopped = true;
    const rows: ArmRow[] = [];
    for (const p of plan) {
      const base = { arm: p.spec.id, model_id: opts.model_id, pictures_requested: 0 };
      if (!p.call) {
        rows.push({
          ...base,
          status: 'skipped',
          reason: p.skip,
          cost_paise: 0,
          pictures_scored: 0,
          kinds: {},
          pictures: [],
        });
        continue;
      }
      if (stopped) {
        rows.push({
          ...base,
          status: 'not_run_cap',
          reason: `cap ${opts.max_paise} paise: spent ${spent}, this room needs ${roomCost}`,
          op: p.call.op,
          prompt_version: p.call.req.prompt_version,
          cost_paise: 0,
          pictures_scored: 0,
          kinds: {},
          pictures: [],
        });
        continue;
      }
      const cost = costOf(p.call);
      spent += cost;
      const pictures: PictureResult[] = [];
      for (let i = 0; i < samples; i++) {
        try {
          const res = await call(provider, p.call);
          const concept = res.concepts[0];
          const notes = [...res.notes];
          // Every returned picture is handed over first, so a paid one is kept even if not scored.
          if (concept) opts.onPicture?.({ room_id: room.id, arm: p.spec.id, index: i, concept });
          if (
            p.spec.guide &&
            notes.some((n) => n === 'guide_dropped' || n === 'reference_dropped')
          ) {
            pictures.push({ index: i, status: 'not_scored', reason: 'guide_not_delivered', notes });
            continue;
          }
          if (!concept) {
            pictures.push({ index: i, status: 'not_scored', reason: 'no_picture', notes });
            continue;
          }
          const grey = await decode(concept);
          if (!grey) {
            pictures.push({
              index: i,
              status: 'not_scored',
              reason: `undecodable:${concept.mime}`,
              notes,
              model_id: res.model_id,
              width: concept.width,
              height: concept.height,
            });
            continue;
          }
          const s = scorePicture(guide, grey);
          pictures.push({
            index: i,
            status: s.ok ? 'scored' : 'not_scored',
            ...(s.ok ? { kinds: s.kinds } : { reason: s.reason }),
            notes,
            model_id: res.model_id,
            width: grey.width,
            height: grey.height,
          });
        } catch (err) {
          const reason = err instanceof AiProviderError ? `provider:${err.kind}` : 'runner_error';
          pictures.push({ index: i, status: 'error', reason, notes: [] });
        }
      }
      rows.push({
        ...base,
        status: 'run',
        op: p.call.op,
        prompt_version: p.call.req.prompt_version,
        model_id: pictures.find((x) => x.model_id)?.model_id ?? opts.model_id,
        cost_paise: cost,
        pictures_requested: samples,
        pictures_scored: pictures.filter((x) => x.status === 'scored').length,
        kinds: meanKinds(pictures),
        pictures,
      });
    }
    rooms.push({
      id: room.id,
      room_class: room.room_class,
      guide_sha256: guide.sha256,
      guide_width: guide.width,
      guide_height: guide.height,
      control: control.ok ? control.kinds : {},
      rows,
    });
  }

  const basis = isFake
    ? 'fake adapter: no provider price (0 paise)'
    : `estimate from the ${provider.name} adapter price lines (provider.estimate); the invoice is the record`;
  return {
    version: IE_M5_REPORT_VERSION,
    set: opts.set ?? 'bench-ie-v0',
    label: opts.label ?? 'bench-ie-v0, original test rooms, not real projects',
    generated_at: opts.generated_at ?? new Date().toISOString(),
    mode: isFake ? 'fake' : 'real',
    provider: provider.name,
    model_id: opts.model_id,
    aspect,
    guide_size: size,
    samples_per_cell: samples,
    method: {
      version: LINE_ALIGN_METHOD,
      tolerance_px: LINE_ALIGN_TOLERANCE_PX,
      angle_deg: LINE_ALIGN_ANGLE_DEG,
      kinds: [...LINE_ALIGN_KINDS],
    },
    pass_mark: null,
    pass_mark_note: PASS_MARK_NOTE,
    guided_switch: sw.on ? 'on' : sw.reason,
    cap_paise: opts.max_paise ?? null,
    spent_paise_estimate: spent,
    spend_basis: basis,
    stopped_by_cap: stopped,
    arms: armList.map(({ spec, skip }) => ({
      id: spec.id,
      label: spec.label,
      status: skip ? 'skipped' : 'run',
      ...(skip ? { reason: skip } : {}),
    })),
    rooms,
  };
}

const fmt = (v: { samples: number; recall: number; shifted_recall: number } | null | undefined) =>
  v ? [v.recall.toFixed(3), v.shifted_recall.toFixed(3), String(v.samples)] : ['n/a', 'n/a', '0'];

/**
 * The report as a markdown table: one row per room and arm, plus each room's control. No average
 * across rooms, no ranking words and no pass mark (doc 14's reporting rule).
 */
export function reportMarkdown(r: ArmReport): string {
  const out: string[] = [];
  out.push(`# IE-M5 arm run: ${r.set}`);
  out.push('');
  out.push(`- Generated: ${r.generated_at}`);
  out.push(`- Mode: ${r.mode}; provider ${r.provider}; model ${r.model_id}`);
  out.push(
    `- Picture: aspect ${r.aspect}, guide ${r.guide_size.width_px} x ${r.guide_size.height_px} px; ${r.samples_per_cell} picture(s) per room and arm`,
  );
  out.push(
    `- Score: ${r.method.version}, tolerance ${r.method.tolerance_px} px at 256 px wide, angle ${r.method.angle_deg} degrees, kinds ${r.method.kinds.join(', ')}`,
  );
  out.push(`- Guided switch: ${r.guided_switch}`);
  out.push(
    `- Spend: ${r.spent_paise_estimate} paise (Rs ${(r.spent_paise_estimate / 100).toFixed(2)}), ${r.spend_basis}; cap ${r.cap_paise === null ? 'none (fake)' : `${r.cap_paise} paise`}${r.stopped_by_cap ? '; STOPPED BY CAP' : ''}`,
  );
  out.push(`- ${r.pass_mark_note}`);
  out.push(
    `- Rooms: ${r.rooms.length}. Recall is the share of the plan's line points with a matching picture edge; chance is the same score for the drawing shifted ${SHIFT_FACTOR * r.method.tolerance_px} px in eight directions. Read them together, per room; "n/a" means no reference line of that kind is in view.`,
  );
  for (const a of r.arms.filter((x) => x.status === 'skipped'))
    out.push(`- Arm ${a.id} (${a.label}) skipped: ${a.reason}`);
  out.push('');
  out.push(
    '| Room | Arm | Status | Pictures scored | Wall recall | Wall chance | Wall points | Opening recall | Opening chance | Opening points | Model | Cost (paise) |',
  );
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const room of r.rooms) {
    const c = room.control;
    out.push(
      `| ${room.id} | control (drawing) | scored | 1/1 | ${fmt(c.wall).join(' | ')} | ${fmt(c.opening).join(' | ')} | none | 0 |`,
    );
    for (const row of room.rows) {
      if (row.status === 'skipped') continue;
      const reasons = [
        ...new Set(row.pictures.filter((p) => p.status !== 'scored').map((p) => p.reason)),
      ].filter(Boolean);
      const status =
        row.status === 'not_run_cap'
          ? 'not run (cap)'
          : reasons.length
            ? `run; ${reasons.join(', ')}`
            : 'run';
      out.push(
        `| ${room.id} | ${row.arm} | ${status} | ${row.pictures_scored}/${row.pictures_requested} | ${fmt(row.kinds.wall).join(' | ')} | ${fmt(row.kinds.opening).join(' | ')} | ${row.model_id} | ${row.cost_paise} |`,
      );
    }
  }
  out.push('');
  return out.join('\n');
}
