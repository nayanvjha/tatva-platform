import {
  AiProviderError,
  type AiFileRef,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageConcept,
  type ImageEditRequest,
  type ImageResult,
  type ProviderSafety,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { safeFetch, type FetchLike } from './http';

/**
 * Wall Studio (22 Nov 2026): the Gemini image adapter, for `room_redesign` and `plan_render` (image
 * edits). It sends the room photo and any reference images inline with the instruction to the
 * Gemini API `generateContent` method and asks for an image back. Text capabilities stay on Claude,
 * so `analyseImage` and `generateText` are refused here. Every provider call goes through
 * `safeFetch` (21/04 section 6.3): allowlisted base URL, no redirects, a size cap, a timeout, and
 * errors as `AiProviderError` kinds, never provider text. J-30 owns retries and failover.
 */
export const GEMINI_ADAPTER = 'gemini';

/** The image model a route uses unless `ai.routes` names another (model page read 22 Nov 2026). */
export const GEMINI_DEFAULT_IMAGE_MODEL = 'gemini-2.5-flash-image';

const BASE_URL = 'https://generativelanguage.googleapis.com';

export const GEMINI_SAFETY: ProviderSafety = {
  baseUrls: [`${BASE_URL}/`],
  followRedirects: false,
  // One returned image is about 1 to 3 MB as base64; leave room for two.
  maxResponseBytes: 24 * 1024 * 1024,
  timeoutMs: 120_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/** Input photos are our own signed storage links; they are read with this cap and timeout. */
const MAX_INPUT_IMAGE_BYTES = 15 * 1024 * 1024;
const INPUT_TIMEOUT_MS = 30_000;

/**
 * Price per output image in US dollars, from the Gemini API pricing page read 22 Nov 2026
 * (gemini-2.5-flash-image: 1290 output tokens per image up to 1024 px, USD 0.039 per image; input
 * USD 0.30 per million tokens). Converted at 95.71 rupees per US dollar (Year-1 Technology Budget
 * v2.0). Estimates only; the provider's invoice is the record. A model not listed is estimated at
 * the flash image line.
 */
const IMAGE_PRICES: Readonly<Record<string, { perImage: number; inputPerM: number }>> = {
  'gemini-2.5-flash-image': { perImage: 0.039, inputPerM: 0.3 },
};
const RUPEES_PER_USD = 95.71;
/** Input tokens counted per input image (upper estimate: the size of one output image). */
const TOKENS_PER_INPUT_IMAGE = 1290;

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

function mimeOf(m: string | undefined): ImageConcept['mime'] | null {
  if (m === 'image/png' || m === 'image/jpeg' || m === 'image/webp') return m;
  return null;
}

/** Reads one of our own signed image links with a size cap; failures are `unavailable`. */
async function readInputImage(ref: AiFileRef, fetchImpl: FetchLike): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(ref.url);
  } catch {
    throw new AiProviderError('refused', 'invalid_input_url');
  }
  if (
    parsed.protocol !== 'https:' &&
    !(parsed.protocol === 'http:' && parsed.hostname.endsWith('.railway.internal'))
  ) {
    throw new AiProviderError('refused', 'input_scheme_not_allowed');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INPUT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(ref.url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!res.ok) throw new AiProviderError('unavailable', `input_${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_INPUT_IMAGE_BYTES)
      throw new AiProviderError('oversize', 'input_too_large');
    return Buffer.from(buf).toString('base64');
  } catch (err) {
    if (err instanceof AiProviderError) throw err;
    if (controller.signal.aborted) throw new AiProviderError('timeout', 'input_timeout');
    throw new AiProviderError('unavailable', 'input_network');
  } finally {
    clearTimeout(timer);
  }
}

export class GeminiAdapter implements AiProvider {
  readonly name = GEMINI_ADAPTER;
  readonly safety = GEMINI_SAFETY;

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
    const inputs = await Promise.all(req.images.map((img) => readInputImage(img, this.fetchImpl)));
    const parts = [
      ...req.images.map((img, i) => ({ inline_data: { mime_type: img.mime, data: inputs[i]! } })),
      { text: req.instruction.length > 0 ? req.instruction : 'Redesign this room.' },
    ];
    const body = JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { responseModalities: ['IMAGE'] },
    });
    const url = `${BASE_URL}/v1beta/models/${encodeURIComponent(req.model_id)}:generateContent`;
    const concepts: ImageConcept[] = [];
    let tokensIn = 0;
    let tokensOut = 0;
    let model = req.model_id;
    // One image per call; the worker asks once per variation, so `concepts` is normally 1.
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
      if (res.status === 413) throw new AiProviderError('oversize', 'provider_413');
      if (res.status >= 400) {
        throw new AiProviderError('refused', `provider_${res.status}`);
      }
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
    return {
      concepts,
      usage: { tokens_in: tokensIn, tokens_out: tokensOut, images_out: concepts.length },
      provider: GEMINI_ADAPTER,
      model_id: model,
      region: 'global',
      latency_ms: Date.now() - started,
    };
  }

  estimate(op: AiOperation, req: StructuredRequest | ImageEditRequest): CostEstimate {
    if (op !== 'editImage') return { paise: 0, basis: 'gemini: only image edits are routed here' };
    const r = req as ImageEditRequest;
    const price = IMAGE_PRICES[r.model_id] ?? IMAGE_PRICES[GEMINI_DEFAULT_IMAGE_MODEL]!;
    const tokensIn = r.images.length * TOKENS_PER_INPUT_IMAGE + Math.ceil(r.instruction.length / 4);
    const usd = r.concepts * (price.perImage + (tokensIn * price.inputPerM) / 1_000_000);
    return {
      paise: Math.ceil(usd * RUPEES_PER_USD * 100),
      basis: `gemini ${r.model_id}: USD ${price.perImage} per output image, USD ${price.inputPerM} per M input tokens (pricing page, read 22 Nov 2026) at 95.71 INR/USD; upper estimate`,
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
