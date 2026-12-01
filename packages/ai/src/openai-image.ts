import { fxBasis, inrPerUsd } from './fx';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageConcept,
  type ImageEditRequest,
  type ImageGenerateRequest,
  type ImageResult,
  type ImageRole,
  type ProviderFeatures,
  type ProviderSafety,
  type SegmentRequest,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { imageSize } from './gemini';
import { readSignedInput, safeFetch, statusError, type FetchLike } from './http';

/**
 * ARD 03B (D-ARD-09): the OpenAI GPT Image adapter, for mask edits (`room_edit`) and as the image
 * fallback. It calls `POST /v1/images/edits` as multipart form data with the base image first (the
 * mask applies to the first image), the references after it, the mask, the prompt and the closed
 * list of options. Text capabilities stay on Claude, so `analyseImage` and `generateText` are
 * refused. Every call goes through `safeFetch`: allowlisted base URL, no redirects, a size cap, a
 * timeout, and errors as `AiProviderError` kinds, never provider text. J-30 owns retries and
 * failover. Registered only when `OPENAI_API_KEY` is set.
 *
 * Organisation verification: OpenAI says "you may need to complete the API Organization
 * Verification from your developer console before using GPT Image models" (image guide, read
 * 23 Nov 2026). The founder does that. Until then calls answer 403, which maps to `refused`, and
 * the member sees the honest "not set up".
 */
export const OPENAI_IMAGE_ADAPTER = 'openai-image';

/**
 * The image model a route uses unless `ai.routes` names another. `gpt-image-2` is documented in the
 * image guide (https://developers.openai.com/api/docs/guides/image-generation, read 23 Nov 2026:
 * "For `gpt-image-2`, omit this parameter" about `input_fidelity`, and its price table). (Written
 * before an `OPENAI_API_KEY` was on staging.) AI3-13: OpenAI's deprecations page (read 27 Nov 2026)
 * retires `gpt-image-2` on 10 Feb 2027, replacement `gpt-image-2.6-sunburst` or `-flare`; the switch
 * waits for the new model's price line.
 */
export const OPENAI_IMAGE_DEFAULT_MODEL = 'gpt-image-2';

const BASE_URL = 'https://api.openai.com';

export const OPENAI_IMAGE_SAFETY: ProviderSafety = {
  baseUrls: [`${BASE_URL}/`],
  followRedirects: false,
  // Up to four 1536x1024 PNGs as base64 in one JSON reply.
  maxResponseBytes: 48 * 1024 * 1024,
  // The guide: "Complex prompts may take up to 2 minutes to process."
  timeoutMs: 180_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/** The three recommended sizes (image guide, read 23 Nov 2026) and the aspect each stands for. */
const SIZES = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' } as const;
type SizeAspect = keyof typeof SIZES;

/**
 * ARD 03B (D-ARD-08): what this adapter can do. The mask is "guidance" ("The model uses the mask as
 * guidance, but may not follow its exact shape with complete precision"); no seed is documented; the
 * guide's example uses four reference images and states no maximum; `n` returns several images per
 * call. API data is not used for training unless the organisation opts in
 * (https://developers.openai.com/api/docs/guides/your-data, as read for the provider evaluation on
 * 23 Nov 2026).
 */
export const OPENAI_IMAGE_FEATURES: ProviderFeatures = {
  // AI3-07: `generateImage` is the text-to-image fallback (`POST /v1/images/generations`).
  ops: ['editImage', 'generateImage'],
  mask: 'guidance',
  seed: false,
  max_refs: 4,
  aspects: Object.keys(SIZES),
  max_long_edge: 1536,
  n_per_call: 4,
  trains_on_inputs: false,
  terms_source:
    'https://developers.openai.com/api/docs/guides/your-data (API data not used for training by default)',
  terms_read: '2026-11-23',
  options: ['quality', 'input_fidelity', 'moderation'],
};

/**
 * Per-image output prices in US dollars for `gpt-image-2` from the image guide's table, read
 * 23 Nov 2026: 1024x1024 low 0.006, medium 0.053, high 0.211; 1536x1024 low 0.005, medium 0.041,
 * high 0.165 (1024x1536 is estimated at the 1536x1024 line). Input images are billed as image tokens
 * at USD 8.00 per million (https://developers.openai.com/api/docs/pricing, read 23 Nov 2026); the
 * guide publishes no token count per input image, so 1,600 tokens per input image is an upper
 * ESTIMATE. `auto` quality is estimated at the high line. Other models are estimated at the
 * `gpt-image-2` lines. 95.71 rupees per US dollar. Estimates only, never invoices.
 */
const PRICE = {
  square: { low: 0.006, medium: 0.053, high: 0.211 },
  wide: { low: 0.005, medium: 0.041, high: 0.165 },
} as const;
const IMAGE_TOKENS_USD_PER_M = 8;
const TOKENS_PER_INPUT_IMAGE = 1600;

interface OpenAiImageReply {
  data?: { b64_json?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** The base first, references next, products last; `guide` images are dropped with a note. */
function rank(role: ImageRole): number {
  if (role === 'room' || role === 'base') return 0;
  return role === 'product' ? 2 : 1;
}

/** The documented size nearest to an aspect, or to the base image when the aspect is `auto` or unset. */
export function openAiSize(aspect: string | undefined, width: number, height: number): string {
  if (aspect && aspect in SIZES) return SIZES[aspect as SizeAspect];
  const r = width / height;
  const pick = (Object.keys(SIZES) as SizeAspect[]).reduce((best, a) => {
    const [w, h] = a.split(':').map(Number) as [number, number];
    const [bw, bh] = best.split(':').map(Number) as [number, number];
    return Math.abs(Math.log(r / (w / h))) < Math.abs(Math.log(r / (bw / bh))) ? a : best;
  }, '1:1' as SizeAspect);
  return SIZES[pick];
}

const extOf = (mime: string) =>
  mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';

export class OpenAiImageAdapter implements AiProvider {
  readonly name = OPENAI_IMAGE_ADAPTER;
  readonly safety = OPENAI_IMAGE_SAFETY;
  readonly features = OPENAI_IMAGE_FEATURES;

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

  async editImage(req: ImageEditRequest): Promise<ImageResult> {
    const started = Date.now();
    if (req.seed !== undefined) throw new AiProviderError('bad_request', 'seed_unsupported');
    if (req.output?.long_edge && req.output.long_edge > OPENAI_IMAGE_FEATURES.max_long_edge)
      throw new AiProviderError('bad_request', 'long_edge_unsupported');
    const aspect = req.output?.aspect;
    if (aspect && aspect !== 'auto' && !(aspect in SIZES))
      throw new AiProviderError('bad_request', 'aspect_unsupported');
    const notes: string[] = [];
    const images = req.images
      .filter((img) => img.role !== 'guide')
      .sort((a, b) => rank(a.role) - rank(b.role));
    if (images.length < req.images.length) notes.push('guide_dropped');
    if (images.length > OPENAI_IMAGE_FEATURES.max_refs + 1)
      throw new AiProviderError('bad_request', 'too_many_images');
    const base = images[0]!;
    // The image and mask "must be of the same format and size"; the worker sends the PNG master.
    if (req.mask && base.mime !== 'image/png')
      throw new AiProviderError('bad_request', 'mask_requires_png_base');
    const [inputs, maskBytes] = await Promise.all([
      Promise.all(images.map((img) => readSignedInput(img.url, this.fetchImpl))),
      req.mask ? readSignedInput(req.mask.url, this.fetchImpl) : Promise.resolve(null),
    ]);
    const size = openAiSize(aspect, base.width, base.height);
    const quality = req.options?.quality ?? 'medium';
    const fidelityAllowed = !req.model_id.startsWith('gpt-image-2');
    if (req.options?.input_fidelity && !fidelityAllowed)
      notes.push('option_ignored:input_fidelity');
    const wanted = req.output?.format;
    if (wanted && wanted !== 'png') notes.push(`format_ignored:${wanted}`);

    const concepts: ImageConcept[] = [];
    let tokensIn = 0;
    let tokensOut = 0;
    let left = req.concepts;
    while (left > 0) {
      const n = Math.min(left, OPENAI_IMAGE_FEATURES.n_per_call);
      const form = new FormData();
      form.append('model', req.model_id);
      images.forEach((img, i) => {
        form.append(
          'image[]',
          new Blob([inputs[i]! as BlobPart], { type: img.mime }),
          `image-${i + 1}.${extOf(img.mime)}`,
        );
      });
      if (maskBytes)
        form.append('mask', new Blob([maskBytes as BlobPart], { type: 'image/png' }), 'mask.png');
      form.append('prompt', req.instruction.length > 0 ? req.instruction : 'Redesign this room.');
      form.append('n', String(n));
      form.append('size', size);
      form.append('quality', quality);
      if (req.options?.input_fidelity && fidelityAllowed)
        form.append('input_fidelity', req.options.input_fidelity);
      form.append('output_format', 'png');
      form.append('moderation', req.options?.moderation ?? 'auto');
      const res = await safeFetch(
        `${BASE_URL}/v1/images/edits`,
        { method: 'POST', headers: { authorization: `Bearer ${this.apiKey}` }, body: form },
        OPENAI_IMAGE_SAFETY,
        this.fetchImpl,
      );
      const failed = statusError(res.status, res.body);
      if (failed) throw failed;
      let reply: OpenAiImageReply;
      try {
        reply = JSON.parse(new TextDecoder().decode(res.body)) as OpenAiImageReply;
      } catch {
        throw new AiProviderError('malformed', 'invalid_json');
      }
      const data = reply.data ?? [];
      if (data.length === 0) throw new AiProviderError('malformed', 'no_image');
      for (const d of data) {
        if (!d.b64_json) throw new AiProviderError('malformed', 'no_image');
        const bytes = new Uint8Array(Buffer.from(d.b64_json, 'base64'));
        const dims = imageSize(bytes);
        if (!dims) throw new AiProviderError('malformed', 'unreadable_image');
        concepts.push({ bytes, mime: 'image/png', width: dims.width, height: dims.height });
      }
      tokensIn += reply.usage?.input_tokens ?? 0;
      tokensOut += reply.usage?.output_tokens ?? 0;
      left -= n;
    }
    return {
      concepts: concepts.slice(0, req.concepts),
      usage: {
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        images_out: Math.min(concepts.length, req.concepts),
      },
      provider: OPENAI_IMAGE_ADAPTER,
      model_id: req.model_id,
      region: 'global',
      latency_ms: Date.now() - started,
      notes,
      seed_used: null,
    };
  }

  /**
   * AI3-07: the text-to-image fallback. `POST /v1/images/generations` as JSON with `model`, `prompt`,
   * `n`, `size`, `quality`, `output_format` and `moderation`; the reply's `data[].b64_json` (image
   * guide https://developers.openai.com/api/docs/guides/image-generation, read 1 Dec 2026: the curl
   * example's path, "set the `n` parameter to generate multiple images at once", the recommended
   * sizes 1024x1024, 1536x1024 and 1024x1536, quality `low`, `medium`, `high` for earlier models,
   * `output_format` default png, `moderation` `auto` or `low`). References are not sent: the
   * generations call takes no input image, so they are dropped with a note.
   */
  async generateImage(req: ImageGenerateRequest): Promise<ImageResult> {
    const started = Date.now();
    if (req.seed !== undefined) throw new AiProviderError('bad_request', 'seed_unsupported');
    if (req.output?.long_edge && req.output.long_edge > OPENAI_IMAGE_FEATURES.max_long_edge)
      throw new AiProviderError('bad_request', 'long_edge_unsupported');
    const aspect = req.output?.aspect;
    const notes: string[] = [];
    // As a fallback it must answer any aspect the route's primary takes: an aspect without its own
    // documented size goes to the nearest of the three, with a note (a 4:3 idea becomes 1536x1024).
    let size: string;
    if (aspect && aspect !== 'auto' && !(aspect in SIZES)) {
      const [w, h] = aspect.split(':').map(Number) as [number, number];
      if (!(w > 0 && h > 0)) throw new AiProviderError('bad_request', 'aspect_unsupported');
      size = openAiSize(undefined, w, h);
      notes.push(`aspect_fitted:${aspect}:${size}`);
    } else size = openAiSize(aspect, 1, 1);
    if ((req.references ?? []).length > 0) notes.push('reference_dropped');
    const wanted = req.output?.format;
    if (wanted && wanted !== 'png') notes.push(`format_ignored:${wanted}`);
    const prompt = req.negative?.trim()
      ? `${req.instruction} Do not show: ${req.negative.trim()}.`
      : req.instruction;
    if (req.negative?.trim()) notes.push('negative_folded');
    const concepts: ImageConcept[] = [];
    let tokensIn = 0;
    let tokensOut = 0;
    let left = req.concepts;
    while (left > 0) {
      const n = Math.min(left, OPENAI_IMAGE_FEATURES.n_per_call);
      const res = await safeFetch(
        `${BASE_URL}/v1/images/generations`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: req.model_id,
            prompt,
            n,
            size,
            quality: 'medium',
            output_format: 'png',
            moderation: 'auto',
          }),
        },
        OPENAI_IMAGE_SAFETY,
        this.fetchImpl,
      );
      const failed = statusError(res.status, res.body);
      if (failed) throw failed;
      let reply: OpenAiImageReply;
      try {
        reply = JSON.parse(new TextDecoder().decode(res.body)) as OpenAiImageReply;
      } catch {
        throw new AiProviderError('malformed', 'invalid_json');
      }
      const data = reply.data ?? [];
      if (data.length === 0) throw new AiProviderError('malformed', 'no_image');
      for (const d of data) {
        if (!d.b64_json) throw new AiProviderError('malformed', 'no_image');
        const bytes = new Uint8Array(Buffer.from(d.b64_json, 'base64'));
        const dims = imageSize(bytes);
        if (!dims) throw new AiProviderError('malformed', 'unreadable_image');
        concepts.push({ bytes, mime: 'image/png', width: dims.width, height: dims.height });
      }
      tokensIn += reply.usage?.input_tokens ?? 0;
      tokensOut += reply.usage?.output_tokens ?? 0;
      left -= n;
    }
    return {
      concepts: concepts.slice(0, req.concepts),
      usage: {
        tokens_in: tokensIn,
        tokens_out: tokensOut,
        images_out: Math.min(concepts.length, req.concepts),
      },
      provider: OPENAI_IMAGE_ADAPTER,
      model_id: req.model_id,
      region: 'global',
      latency_ms: Date.now() - started,
      notes,
      seed_used: null,
    };
  }

  estimate(
    op: AiOperation,
    req: StructuredRequest | ImageEditRequest | SegmentRequest | ImageGenerateRequest,
  ): CostEstimate {
    if (op !== 'editImage' && op !== 'generateImage')
      return { paise: 0, basis: 'openai-image: only image edits and generations are routed here' };
    // A generation sends no input image (references are dropped), so only output images are priced.
    const r =
      op === 'generateImage'
        ? (() => {
            const g = req as ImageGenerateRequest;
            return {
              model_id: g.model_id,
              output: g.output,
              concepts: g.concepts,
              images: [],
              mask: undefined,
              options: undefined,
            };
          })()
        : (req as ImageEditRequest);
    const base = r.images[0];
    const size = openAiSize(r.output?.aspect, base?.width ?? 1, base?.height ?? 1);
    const line = size === '1024x1024' ? PRICE.square : PRICE.wide;
    const q = r.options?.quality;
    const quality =
      q === 'low' || q === 'medium' ? q : q === 'high' || q === 'auto' ? 'high' : 'medium';
    const perImage = line[quality];
    const inputImages = r.images.length + (r.mask ? 1 : 0);
    const usd =
      r.concepts * perImage +
      (inputImages * TOKENS_PER_INPUT_IMAGE * IMAGE_TOKENS_USD_PER_M) / 1_000_000;
    return {
      paise: Math.ceil(usd * inrPerUsd() * 100),
      basis: `openai-image ${r.model_id}: USD ${perImage} per ${size} ${quality} image (gpt-image-2 table, image guide, read 23 Nov 2026), input images at USD 8 per M image tokens (pricing page, read 23 Nov 2026, 1600 tokens each estimated) at ${fxBasis()}; estimate`,
    };
  }

  async health(): Promise<{ ok: boolean; latency_ms: number }> {
    const started = Date.now();
    try {
      const res = await safeFetch(
        `${BASE_URL}/v1/models/${OPENAI_IMAGE_DEFAULT_MODEL}`,
        { method: 'GET', headers: { authorization: `Bearer ${this.apiKey}` } },
        OPENAI_IMAGE_SAFETY,
        this.fetchImpl,
      );
      return { ok: res.status === 200, latency_ms: Date.now() - started };
    } catch {
      return { ok: false, latency_ms: Date.now() - started };
    }
  }
}
