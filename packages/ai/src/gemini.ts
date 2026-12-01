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
import { readSignedInput, safeFetch, statusError, type FetchLike } from './http';

/**
 * Wall Studio (22 Nov 2026): the Gemini image adapter, for `room_redesign` and `plan_render` (image
 * edits). It sends the room photo and any reference images inline with the instruction to the
 * Gemini API `generateContent` method and asks for an image back. Text capabilities stay on Claude,
 * so `analyseImage` and `generateText` are refused here. Every provider call goes through
 * `safeFetch` (21/04 section 6.3): allowlisted base URL, no redirects, a size cap, a timeout, and
 * errors as `AiProviderError` kinds, never provider text. J-30 owns retries and failover.
 */
export const GEMINI_ADAPTER = 'gemini';

/**
 * The image model a route uses unless `ai.routes` names another (D-ARD-09). ARD 03B verified it on
 * the official image guide, read 23 Nov 2026 (https://aistudio.google.com/docs/image-generation):
 * "Recommended for all new projects to use Nano Banana 2.1." (When this was written no
 * `GEMINI_API_KEY` was on staging; real runs on staging followed from 25 Nov, LIVE-01.) `gemini-2.5-flash-image` is deprecated and shuts down on
 * 15 Mar 2027 (pricing page, same date), so it is no longer the default.
 */
export const GEMINI_DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';

const BASE_URL = 'https://generativelanguage.googleapis.com';

export const GEMINI_SAFETY: ProviderSafety = {
  baseUrls: [`${BASE_URL}/`],
  followRedirects: false,
  // One returned 2K image is a few MB as base64; leave room for two.
  maxResponseBytes: 24 * 1024 * 1024,
  timeoutMs: 120_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/**
 * Aspect ratios `generationConfig.imageConfig.aspectRatio` accepts that the port can ask for (API
 * reference for `generateContent`, read 23 Nov 2026, https://aistudio.google.com/api-reference/generate-content:
 * 1:1, 1:4, 4:1, 1:8, 8:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9; unset lets the model
 * choose from the reference images). `auto` sends no aspect ratio.
 */
const GEMINI_ASPECTS = ['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16'];

/**
 * AI3-07 (1 Dec 2026): text to image is the same `generateContent` call with no room or base image:
 * the parts are the optional references (each after its role line) and the instruction, and
 * `generationConfig` is unchanged (`responseModalities: ['IMAGE']`, `imageConfig.aspectRatio` and
 * `imageSize`). Read 1 Dec 2026: the `generateContent` reference
 * (https://aistudio.google.com/api-reference/generate-content) lists `IMAGE` as a response modality
 * ("Indicates the model should return images") but shows no text-only image example; the image guide
 * (https://aistudio.google.com/docs/image-generation) now shows text to image on the Interactions
 * API (`/v1beta/interactions`, `response_format`). This adapter keeps `generateContent`, which
 * staging has run for edits on this model since 25 Nov; a text-only call is the same request
 * without the image part. Because no vendor page shows that text-only call, seed 102 adds no route;
 * a staging real-model check comes first (AI3-07 tracker row).
 *
 * ARD 03B (D-ARD-08): what the Gemini adapter can do. No mask and no seed are documented on the
 * image guide (read 23 Nov 2026). Nano Banana 2.1 takes up to 10 object images and 4 character
 * images; 10 is the reference limit used. Long edge capped at 2048 for this series (4K postponed,
 * research overview item 10). Paid tier: "Used to improve our products" is "No" on the pricing page.
 */
export const GEMINI_FEATURES: ProviderFeatures = {
  ops: ['editImage', 'generateImage'],
  mask: 'none',
  seed: false,
  max_refs: 10,
  aspects: GEMINI_ASPECTS,
  max_long_edge: 2048,
  n_per_call: 1,
  trains_on_inputs: false,
  terms_source:
    'https://aistudio.google.com/docs/pricing (paid tier: not used to improve products) and https://aistudio.google.com/docs/terms (Paid Services)',
  terms_read: '2026-11-23',
};

/**
 * Prices in US dollars from the Gemini API pricing page read 23 Nov 2026
 * (https://aistudio.google.com/docs/pricing), standard paid tier, per output image by size line, and
 * per million input tokens:
 * - gemini-nano-banana-2.1: USD 0.0336 (1K), 0.0504 (2K), 0.113 (4K); input USD 1.50 per M.
 * - gemini-3.1-flash-lite-image: USD 0.0336 (1K; no 2K or 4K price listed, so the 1K line is used); input USD 0.25 per M.
 * - gemini-2.5-flash-image (deprecated, shuts down 15 Mar 2027): USD 0.039 per image up to 1024 px; input USD 0.30 per M.
 * Converted at 95.71 rupees per US dollar (Year-1 Technology Budget v2.0). Estimates only; the
 * provider's invoice is the record. A model not listed is estimated at the default model's lines.
 */
const IMAGE_PRICES: Readonly<
  Record<string, { k1: number; k2: number; k4: number; inputPerM: number }>
> = {
  'gemini-nano-banana-2.1': { k1: 0.0336, k2: 0.0504, k4: 0.113, inputPerM: 1.5 },
  'gemini-3.1-flash-lite-image': { k1: 0.0336, k2: 0.0336, k4: 0.0336, inputPerM: 0.25 },
  'gemini-2.5-flash-image': { k1: 0.039, k2: 0.039, k4: 0.039, inputPerM: 0.3 },
};
/** Input tokens counted per input image (upper estimate: the size of one 1K output image). */
const TOKENS_PER_INPUT_IMAGE = 1290;

/** The size line for a long edge: 1K up to 1024, 2K up to 2048, 4K above (1K when not asked). */
export function sizeLine(longEdge: number | undefined): '1K' | '2K' | '4K' {
  if (!longEdge || longEdge <= 1024) return '1K';
  return longEdge <= 2048 ? '2K' : '4K';
}

/** The short text part sent before each reference image, by role. */
const ROLE_LEAD: Partial<Record<ImageRole, string>> = {
  reference_style: 'Reference for style only:',
  reference_colour: 'Reference for colour only:',
  reference_material: 'Reference for materials only:',
  reference_furniture: 'Reference for furniture only:',
  reference_lighting: 'Reference for lighting only:',
  reference_layout: 'Reference for layout only:',
  product: 'Product to place:',
};

/** Models where `imageSize` is documented (the Gemini 3 image family; not the legacy 2.5 model). */
const SIZE_MODELS = (model: string) => !model.startsWith('gemini-2.');

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
}

interface GeminiReply {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
}

const POLICY_FINISH = new Set([
  'SAFETY',
  'IMAGE_SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'RECITATION',
  'IMAGE_PROHIBITED_CONTENT',
  'IMAGE_RECITATION',
]);

/** Width and height of a PNG or JPEG, or null when the bytes are neither. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (
    bytes.length > 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1]!;
      const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          height: (bytes[i + 5]! << 8) | bytes[i + 6]!,
          width: (bytes[i + 7]! << 8) | bytes[i + 8]!,
        };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Parts order: room or base, references, products. */
function rank(role: ImageRole): number {
  if (role === 'room' || role === 'base') return 0;
  return role === 'product' ? 2 : 1;
}

function mimeOf(m: string | undefined): ImageConcept['mime'] | null {
  if (m === 'image/png' || m === 'image/jpeg' || m === 'image/webp') return m;
  return null;
}

export class GeminiAdapter implements AiProvider {
  readonly name = GEMINI_ADAPTER;
  readonly safety = GEMINI_SAFETY;
  readonly features = GEMINI_FEATURES;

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
    // The adapter defends itself (ARD 03B, E2): the worker's fitImageRequest drops these first.
    if (req.mask) throw new AiProviderError('bad_request', 'mask_unsupported');
    if (req.seed !== undefined) throw new AiProviderError('bad_request', 'seed_unsupported');
    if (req.options && Object.values(req.options).some((v) => v !== undefined))
      throw new AiProviderError('bad_request', 'options_unsupported');
    if (req.output?.long_edge && req.output.long_edge > GEMINI_FEATURES.max_long_edge)
      throw new AiProviderError('bad_request', 'long_edge_unsupported');
    const aspect = req.output?.aspect;
    if (aspect && !GEMINI_ASPECTS.includes(aspect))
      throw new AiProviderError('bad_request', 'aspect_unsupported');
    const notes: string[] = [];
    // Never send a guide image to Gemini (it has no documented use for one).
    const images = req.images.filter((img) => img.role !== 'guide');
    if (images.length < req.images.length) notes.push('guide_dropped');
    if (images.length > GEMINI_FEATURES.max_refs + 1)
      throw new AiProviderError('bad_request', 'too_many_images');
    const inputs = await Promise.all(
      images.map(async (img) =>
        Buffer.from(await readSignedInput(img.url, this.fetchImpl)).toString('base64'),
      ),
    );
    // Parts by role: the room or base first, then each reference after a short line naming its role,
    // then products, then the instruction.
    const order = images
      .map((img, i) => ({ img, data: inputs[i]! }))
      .sort((x, y) => rank(x.img.role) - rank(y.img.role));
    const parts: Record<string, unknown>[] = [];
    for (const { img, data } of order) {
      const lead = ROLE_LEAD[img.role];
      if (lead) parts.push({ text: lead });
      parts.push({ inline_data: { mime_type: img.mime, data } });
    }
    parts.push({ text: req.instruction.length > 0 ? req.instruction : 'Redesign this room.' });
    return this.call(parts, req, notes, started);
  }

  /**
   * AI3-07: a new picture from words, with optional style references (no room, no base, no mask).
   * The same checks as an edit; the references go in role order before the instruction.
   */
  async generateImage(req: ImageGenerateRequest): Promise<ImageResult> {
    const started = Date.now();
    if (req.seed !== undefined) throw new AiProviderError('bad_request', 'seed_unsupported');
    if (req.output?.long_edge && req.output.long_edge > GEMINI_FEATURES.max_long_edge)
      throw new AiProviderError('bad_request', 'long_edge_unsupported');
    const aspect = req.output?.aspect;
    if (aspect && !GEMINI_ASPECTS.includes(aspect))
      throw new AiProviderError('bad_request', 'aspect_unsupported');
    const notes: string[] = [];
    const refs = (req.references ?? []).filter(
      (img) => img.role !== 'guide' && img.role !== 'room' && img.role !== 'base',
    );
    if (refs.length < (req.references ?? []).length) notes.push('reference_dropped');
    if (refs.length > GEMINI_FEATURES.max_refs)
      throw new AiProviderError('bad_request', 'too_many_images');
    const inputs = await Promise.all(
      refs.map(async (img) =>
        Buffer.from(await readSignedInput(img.url, this.fetchImpl)).toString('base64'),
      ),
    );
    const parts: Record<string, unknown>[] = [];
    refs
      .map((img, i) => ({ img, data: inputs[i]! }))
      .sort((x, y) => rank(x.img.role) - rank(y.img.role))
      .forEach(({ img, data }) => {
        const lead = ROLE_LEAD[img.role];
        if (lead) parts.push({ text: lead });
        parts.push({ inline_data: { mime_type: img.mime, data } });
      });
    // A documented negative field does not exist; fold it into the words.
    const instruction = req.negative?.trim()
      ? `${req.instruction} Do not show: ${req.negative.trim()}.`
      : req.instruction;
    if (req.negative?.trim()) notes.push('negative_folded');
    parts.push({ text: instruction });
    return this.call(parts, req, notes, started);
  }

  /** One `generateContent` call per concept; the shared tail of an edit and a generation. */
  private async call(
    parts: Record<string, unknown>[],
    req: Pick<ImageEditRequest, 'model_id' | 'concepts' | 'output'>,
    notes: string[],
    started: number,
  ): Promise<ImageResult> {
    const aspect = req.output?.aspect;
    const imageConfig: Record<string, string> = {};
    if (aspect && aspect !== 'auto') imageConfig.aspectRatio = aspect;
    if (req.output?.long_edge && SIZE_MODELS(req.model_id))
      imageConfig.imageSize = sizeLine(req.output.long_edge);
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE'],
        ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
      },
    });
    const url = `${BASE_URL}/v1beta/models/${encodeURIComponent(req.model_id)}:generateContent`;
    const concepts: ImageConcept[] = [];
    let tokensIn = 0;
    let tokensOut = 0;
    let model = req.model_id;
    // One image per call (n_per_call 1); the worker asks once per concept, so `concepts` is normally 1.
    for (let n = 0; n < req.concepts; n++) {
      const res = await safeFetch(
        url,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': this.apiKey },
          body,
        },
        GEMINI_SAFETY,
        this.fetchImpl,
      );
      const failed = statusError(res.status, res.body);
      if (failed) throw failed;
      let reply: GeminiReply;
      try {
        reply = JSON.parse(new TextDecoder().decode(res.body)) as GeminiReply;
      } catch {
        throw new AiProviderError('malformed', 'invalid_json');
      }
      if (reply.promptFeedback?.blockReason)
        throw new AiProviderError('policy', 'provider_blocked');
      const cand = reply.candidates?.[0];
      if (cand?.finishReason && POLICY_FINISH.has(cand.finishReason)) {
        throw new AiProviderError('policy', 'provider_refusal');
      }
      const img = (cand?.content?.parts ?? []).find(
        (p) => p.inlineData?.data ?? p.inline_data?.data,
      );
      const data = img?.inlineData?.data ?? img?.inline_data?.data;
      const mime = mimeOf(img?.inlineData?.mimeType ?? img?.inline_data?.mime_type);
      if (!data || !mime) throw new AiProviderError('malformed', 'no_image');
      const bytes = new Uint8Array(Buffer.from(data, 'base64'));
      const size = imageSize(bytes);
      if (!size) throw new AiProviderError('malformed', 'unreadable_image');
      concepts.push({ bytes, mime, width: size.width, height: size.height });
      tokensIn += reply.usageMetadata?.promptTokenCount ?? 0;
      tokensOut += reply.usageMetadata?.candidatesTokenCount ?? 0;
      if (reply.modelVersion) model = reply.modelVersion;
    }
    const wanted = req.output?.format;
    if (wanted && concepts.some((c) => c.mime !== `image/${wanted}`))
      notes.push(`format_ignored:${wanted}`);
    return {
      concepts,
      usage: { tokens_in: tokensIn, tokens_out: tokensOut, images_out: concepts.length },
      provider: GEMINI_ADAPTER,
      model_id: model,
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
      return { paise: 0, basis: 'gemini: only image edits and generations are routed here' };
    // A generation has `references` (optional) where an edit has `images`.
    const r =
      op === 'generateImage'
        ? (() => {
            const g = req as unknown as ImageGenerateRequest;
            return {
              model_id: g.model_id,
              output: g.output,
              concepts: g.concepts,
              instruction: g.instruction,
              images: g.references ?? [],
            };
          })()
        : (req as ImageEditRequest);
    const price = IMAGE_PRICES[r.model_id] ?? IMAGE_PRICES[GEMINI_DEFAULT_IMAGE_MODEL]!;
    const line = sizeLine(r.output?.long_edge);
    const perImage = line === '1K' ? price.k1 : line === '2K' ? price.k2 : price.k4;
    const tokensIn = r.images.length * TOKENS_PER_INPUT_IMAGE + Math.ceil(r.instruction.length / 4);
    const usd = r.concepts * (perImage + (tokensIn * price.inputPerM) / 1_000_000);
    return {
      paise: Math.ceil(usd * inrPerUsd() * 100),
      basis: `gemini ${r.model_id}: USD ${perImage} per ${line} output image, USD ${price.inputPerM} per M input tokens (pricing page, read 23 Nov 2026) at ${fxBasis()}; upper estimate`,
    };
  }

  async health(): Promise<{ ok: boolean; latency_ms: number }> {
    const started = Date.now();
    try {
      const res = await safeFetch(
        `${BASE_URL}/v1beta/models/${GEMINI_DEFAULT_IMAGE_MODEL}`,
        { method: 'GET', headers: { 'x-goog-api-key': this.apiKey } },
        GEMINI_SAFETY,
        this.fetchImpl,
      );
      return { ok: res.status === 200, latency_ms: Date.now() - started };
    } catch {
      return { ok: false, latency_ms: Date.now() - started };
    }
  }
}
