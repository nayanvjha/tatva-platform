import { fxBasis, inrPerUsd } from './fx';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageResult,
  type ProviderFeatures,
  type ProviderSafety,
  type SegmentMask,
  type SegmentRequest,
  type SegmentResult,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { imageSize } from './gemini';
import { safeFetch, statusError, type FetchLike } from './http';

/**
 * ARD 03B (D-ARD-09, D-ARD-16): the segmentation adapter skeleton, SAM 3 on fal, for tap-to-select
 * (`room_segment`). Only `segment` is offered; image edits and text are refused. J-30 dispatch of
 * `room_segment` and mask storage are P09's work. Registered only when `FAL_KEY` is set.
 *
 * Endpoint and fields, read 23 Nov 2026 on https://fal.ai/models/fal-ai/sam-3/image/api and the fal
 * sync API reference (https://fal.ai/docs/api-reference/inference-api/sync/run.md):
 * - synchronous call `POST https://fal.run/fal-ai/sam-3/image` with `Authorization: Key <FAL_KEY>`;
 * - input `image_url`, `prompt` (one text prompt, default "wheel"), `point_prompts` (`x`, `y` integer
 *   pixels, `label` 1 foreground or 0 background), `box_prompts` (`x_min`, `y_min`, `x_max`,
 *   `y_max` integer pixels), `output_format`, `return_multiple_masks`, `max_masks`,
 *   `include_scores`, `include_boxes`, `sync_mode` (media returned as data URIs);
 * - output `masks` (images with `url`, `width`, `height`), `scores`, `boxes` (normalised
 *   `[cx, cy, w, h]`), `metadata` (`index`, `score`, `box`).
 * One text prompt per call, so each label is its own call (points and boxes go with each call). With
 * no label the `prompt` field is left out; whether the model then ignores its "wheel" default is
 * UNVERIFIED until a live call. `sync_mode` is set so masks come back inline; the host fal serves
 * result files from is not documented on those pages, so a returned https link is read only from the
 * fal media hosts below (UNVERIFIED names, seen in fal's public examples) with a size cap.
 *
 * Data terms (fal terms, last updated 8 Sep 2026, read 23 Nov 2026, https://fal.ai/terms): section
 * 6(c) lets fal use "Usage Data", which "may include data based on or derived from Customer Input",
 * to develop its "AI models"; nothing states that API inputs are not used for training. So
 * `trains_on_inputs` is true: no member photo is sent here, and `room_segment` reports "not set up"
 * until written no-training terms exist (D-ARD-09, never guess false).
 */
export const FAL_ADAPTER = 'fal';

/** The SAM 3 image endpoint on fal (model page read 23 Nov 2026). */
export const FAL_SAM3_MODEL = 'fal-ai/sam-3/image';

const BASE_URL = 'https://fal.run';

export const FAL_SAFETY: ProviderSafety = {
  baseUrls: [`${BASE_URL}/`],
  followRedirects: false,
  // Up to 32 masks as PNG data URIs.
  maxResponseBytes: 32 * 1024 * 1024,
  timeoutMs: 60_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/** Result file hosts (UNVERIFIED, see the header); only used when fal answers with a link. */
export const FAL_MEDIA_SAFETY: ProviderSafety = {
  baseUrls: ['https://v3.fal.media/', 'https://v3b.fal.media/', 'https://fal.media/'],
  followRedirects: false,
  maxResponseBytes: 8 * 1024 * 1024,
  timeoutMs: 30_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/** One mask is at most this large, inline or downloaded. */
const MAX_MASK_BYTES = 8 * 1024 * 1024;

/**
 * ARD 03B: segmentation only. The model page says "Up to 32 masks" (`max_masks`). `trains_on_inputs`
 * is true from the fal terms reading above.
 */
export const FAL_FEATURES: ProviderFeatures = {
  ops: ['segment'],
  mask: 'none',
  seed: false,
  max_refs: 0,
  aspects: [],
  max_long_edge: 2048,
  n_per_call: 1,
  trains_on_inputs: true,
  terms_source:
    'https://fal.ai/terms (updated 8 Sep 2026): section 6(c) Usage Data derived from Customer Input may develop AI models; no no-training statement',
  terms_read: '2026-11-23',
};

/** USD 0.005 per request (model page: "Your request will cost $0.005 per request.", read 23 Nov 2026). */
const USD_PER_REQUEST = 0.005;

interface FalImage {
  url?: string;
  width?: number;
  height?: number;
}

interface FalReply {
  masks?: FalImage[];
  scores?: number[];
  boxes?: number[][];
}

/** The fal request bodies for one segment request: one per label, or one without a label. */
export function falBodies(req: SegmentRequest): Record<string, unknown>[] {
  const w = req.image.width;
  const h = req.image.height;
  const px = (v: number, max: number) => Math.min(max - 1, Math.max(0, Math.round(v * (max - 1))));
  const shared: Record<string, unknown> = {
    image_url: req.image.url,
    output_format: 'png',
    return_multiple_masks: true,
    max_masks: req.max_masks,
    include_scores: true,
    include_boxes: true,
    sync_mode: true,
    ...(req.points.length > 0
      ? {
          point_prompts: req.points.map((p) => ({
            x: px(p.x, w),
            y: px(p.y, h),
            label: p.positive ? 1 : 0,
          })),
        }
      : {}),
    ...(req.boxes.length > 0
      ? {
          box_prompts: req.boxes.map((b) => ({
            x_min: px(Math.min(b.x0, b.x1), w),
            y_min: px(Math.min(b.y0, b.y1), h),
            x_max: px(Math.max(b.x0, b.x1), w),
            y_max: px(Math.max(b.y0, b.y1), h),
          })),
        }
      : {}),
  };
  return req.labels.length > 0
    ? req.labels.map((label) => ({ ...shared, prompt: label }))
    : [shared];
}

export class FalAdapter implements AiProvider {
  readonly name = FAL_ADAPTER;
  readonly safety = FAL_SAFETY;
  readonly features = FAL_FEATURES;

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  analyseImage(_req: StructuredRequest): Promise<StructuredResult> {
    return Promise.reject(new AiProviderError('refused', 'unsupported_operation'));
  }

  generateText(_req: StructuredRequest): Promise<StructuredResult> {
    return Promise.reject(new AiProviderError('refused', 'unsupported_operation'));
  }

  editImage(_req: ImageEditRequest): Promise<ImageResult> {
    return Promise.reject(new AiProviderError('refused', 'unsupported_operation'));
  }

  async segment(req: SegmentRequest): Promise<SegmentResult> {
    const started = Date.now();
    const bodies = falBodies(req);
    const labels = req.labels.length > 0 ? req.labels : [null];
    const masks: SegmentMask[] = [];
    const notes: string[] = [];
    for (let c = 0; c < bodies.length && masks.length < req.max_masks; c++) {
      const res = await safeFetch(
        `${BASE_URL}/${req.model_id}`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Key ${this.apiKey}` },
          body: JSON.stringify(bodies[c]),
        },
        FAL_SAFETY,
        this.fetchImpl,
      );
      const failed = statusError(res.status, res.body);
      if (failed) throw failed;
      let reply: FalReply;
      try {
        reply = JSON.parse(new TextDecoder().decode(res.body)) as FalReply;
      } catch {
        throw new AiProviderError('malformed', 'invalid_json');
      }
      const list = reply.masks ?? [];
      for (let i = 0; i < list.length && masks.length < req.max_masks; i++) {
        const bytes = await this.maskBytes(list[i]!);
        const dims = imageSize(bytes);
        if (!dims) throw new AiProviderError('malformed', 'unreadable_mask');
        const b = reply.boxes?.[i];
        masks.push({
          label: labels[c] ?? null,
          score: typeof reply.scores?.[i] === 'number' ? reply.scores[i]! : 0,
          bytes,
          width: dims.width,
          height: dims.height,
          box:
            b && b.length === 4
              ? {
                  x0: Math.max(0, b[0]! - b[2]! / 2),
                  y0: Math.max(0, b[1]! - b[3]! / 2),
                  x1: Math.min(1, b[0]! + b[2]! / 2),
                  y1: Math.min(1, b[1]! + b[3]! / 2),
                }
              : null,
        });
      }
    }
    if (masks.length === 0) notes.push('no_masks');
    return {
      masks,
      usage: { tokens_in: 0, tokens_out: 0, images_out: masks.length },
      provider: FAL_ADAPTER,
      model_id: req.model_id,
      region: 'global',
      latency_ms: Date.now() - started,
      notes,
    };
  }

  /** A mask's PNG bytes: inline data URI (sync_mode) or a capped read from a fal media host. */
  private async maskBytes(img: FalImage): Promise<Uint8Array> {
    const url = img.url ?? '';
    if (url.startsWith('data:')) {
      const comma = url.indexOf(',');
      if (comma < 0 || !url.slice(0, comma).includes(';base64'))
        throw new AiProviderError('malformed', 'mask_data_uri');
      // Base64 is 4/3 of the bytes: refuse before decoding anything too large.
      if (((url.length - comma - 1) * 3) / 4 > MAX_MASK_BYTES)
        throw new AiProviderError('oversize', 'mask_too_large');
      return new Uint8Array(Buffer.from(url.slice(comma + 1), 'base64'));
    }
    if (!url) throw new AiProviderError('malformed', 'mask_missing');
    const res = await safeFetch(url, { method: 'GET' }, FAL_MEDIA_SAFETY, this.fetchImpl);
    if (res.status !== 200) throw new AiProviderError('unavailable', `mask_${res.status}`);
    return res.body;
  }

  estimate(
    op: AiOperation,
    req: StructuredRequest | ImageEditRequest | SegmentRequest,
  ): CostEstimate {
    if (op !== 'segment') return { paise: 0, basis: 'fal: only segmentation is routed here' };
    const r = req as SegmentRequest;
    const calls = Math.max(1, r.labels.length);
    return {
      paise: Math.ceil(calls * USD_PER_REQUEST * inrPerUsd() * 100),
      basis: `fal ${r.model_id}: USD 0.005 per request x ${calls} (model page, read 23 Nov 2026) at ${fxBasis()}; estimate`,
    };
  }

  /** fal documents no free health call; the adapter reports whether it can authenticate at all. */
  health(): Promise<{ ok: boolean; latency_ms: number }> {
    return Promise.resolve({ ok: this.apiKey.length > 0, latency_ms: 0 });
  }
}
