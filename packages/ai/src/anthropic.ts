import { fxBasis, inrPerUsd } from './fx';
import Anthropic from '@anthropic-ai/sdk';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageResult,
  type ProviderFeatures,
  type ProviderSafety,
  type SegmentRequest,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { safeFetch, statusError, type FetchLike } from './http';
import { nativeSchemaCapabilities, toStrictSchema, UnsupportedSchemaError } from './strict-schema';

/**
 * EC-009a (Claude): the first real adapter. Text and image understanding through the Anthropic
 * Messages API (`room_analysis`, `design_brief`, `moodboard`, the assistant, the plan and pro
 * capabilities). Claude does not make images, so `editImage` (`room_redesign`, `plan_render`) is
 * refused and those routes stay on another provider. Every call goes through `safeFetch` (21/04
 * section 6.3): the SDK's own fetch is replaced, retries are off (J-30 owns retry and failover), and
 * errors leave as `AiProviderError` kinds, never provider text.
 */
export const ANTHROPIC_ADAPTER = 'anthropic';

/**
 * AI3-01: routes (`ai.routes`) always name the model; there is no hidden default for live traffic.
 * `ANTHROPIC_HEALTH_MODEL` is the model the provider check looks up (the one every seeded route uses).
 * `ANTHROPIC_PRICE_FALLBACK_MODEL` prices a model missing from the price table at the dearest line,
 * so the monthly envelope stays an upper estimate.
 */
export const ANTHROPIC_HEALTH_MODEL = 'claude-sonnet-5-5';
export const ANTHROPIC_PRICE_FALLBACK_MODEL = 'claude-opus-5-5';

const BASE_URL = 'https://api.anthropic.com';

export const ANTHROPIC_SAFETY: ProviderSafety = {
  baseUrls: [`${BASE_URL}/`],
  followRedirects: false,
  maxResponseBytes: 4 * 1024 * 1024,
  timeoutMs: 120_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/**
 * ARD 03B (D-ARD-08): text and image understanding only. Up to 4 images per request (the
 * `StructuredRequest` maximum). Anthropic's Commercial Terms, read 23 Nov 2026: "Anthropic may not
 * train models on Customer Content from Services."
 */
export const ANTHROPIC_FEATURES: ProviderFeatures = {
  ops: ['analyseImage', 'generateText'],
  mask: 'none',
  seed: false,
  max_refs: 4,
  aspects: [],
  max_long_edge: 0,
  n_per_call: 1,
  trains_on_inputs: false,
  terms_source:
    'https://www.anthropic.com/legal/commercial-terms (section B: no training on Customer Content)',
  terms_read: '2026-11-23',
};

/**
 * Price lines (USD per million tokens) from the Anthropic pricing page, read 20 Nov 2026, converted at
 * 95.71 rupees per US dollar (the rate in the Year-1 Technology Budget v2.0). Estimates only; the
 * provider's invoice is the record. A model not listed is estimated at the Opus 5.5 line.
 */
const PRICES: Readonly<Record<string, { input: number; output: number }>> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
/** Room for adaptive thinking on top of the visible answer (thinking counts against `max_tokens`). */
const THINKING_HEADROOM = 8000;

type Block = Anthropic.Beta.BetaContentBlockParam;

function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/** The SDK's fetch, routed through the safety layer. */
export function anthropicFetch(safety: ProviderSafety, fetchImpl: FetchLike = fetch) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const res = await safeFetch(requestUrl(input), init ?? {}, safety, fetchImpl);
    return new Response(res.body as BodyInit, { status: res.status, headers: res.headers });
  };
}

/** Finds the `AiProviderError` the safety layer threw, wherever the SDK wrapped it. */
function providerCause(err: unknown): AiProviderError | undefined {
  let at: unknown = err;
  for (let i = 0; i < 5 && at; i++) {
    if (at instanceof AiProviderError) return at;
    at = (at as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Maps any failure to an `AiProviderError` kind (no provider text leaves the adapter). */
export function toProviderError(err: unknown): AiProviderError {
  const cause = providerCause(err);
  if (cause) return cause;
  if (err instanceof Anthropic.APIConnectionTimeoutError)
    return new AiProviderError('timeout', 'provider_timeout');
  if (err instanceof Anthropic.RateLimitError)
    return new AiProviderError('rate_limited', 'provider_429');
  if (err instanceof Anthropic.APIError) {
    const status: number = typeof err.status === 'number' ? err.status : 0;
    if (status === 529 || status >= 500)
      return new AiProviderError('unavailable', `provider_${status}`);
    // ARD 03B (debt 6): 400 about the image is input_rejected, other 400, 404 and 422 bad_request,
    // 401 and 403 refused, 402 unavailable, 413 oversize. The SDK's message is matched, never kept.
    return (
      statusError(status, err.message) ?? new AiProviderError('bad_request', `provider_${status}`)
    );
  }
  if (err instanceof Anthropic.APIConnectionError)
    return new AiProviderError('unavailable', 'network');
  return new AiProviderError('unavailable', 'unknown');
}

/** The JSON object in a reply (a fenced block or bare), or `malformed`. */
export function parseJsonReply(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = (fenced?.[1] ?? text).trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new AiProviderError('malformed', 'no_json');
  try {
    return JSON.parse(body.slice(start, end + 1)) as unknown;
  } catch {
    throw new AiProviderError('malformed', 'invalid_json');
  }
}

/** Legacy mode: the schema travels inside the system prompt and the reply is scraped for JSON. */
function systemPrompt(req: StructuredRequest): string {
  return [
    req.system,
    'Answer with one JSON object only, with no text before or after it.',
    `The object must match this JSON schema:\n${JSON.stringify(req.schema)}`,
  ].join('\n\n');
}

/** Native mode: the API enforces the schema, so the system prompt carries only the instructions. */
function nativeSystemPrompt(req: StructuredRequest): string {
  return [req.system, 'Answer with one JSON object that follows the response format.'].join('\n\n');
}

/** Options for the adapter (AI3-01). */
export interface AnthropicOptions {
  /** `ANTHROPIC_NATIVE_SCHEMA`: capabilities that use native structured output (default none). */
  nativeSchema?: string | undefined;
}

function userContent(req: StructuredRequest): Block[] {
  const images: Block[] = req.images.map((img) => ({
    type: 'image',
    source: { type: 'url', url: img.url },
  }));
  return [...images, { type: 'text', text: req.user_text.length > 0 ? req.user_text : '-' }];
}

export class AnthropicAdapter implements AiProvider {
  readonly name = ANTHROPIC_ADAPTER;
  readonly safety = ANTHROPIC_SAFETY;
  readonly features = ANTHROPIC_FEATURES;
  private readonly client: Anthropic;
  private readonly native: ReadonlySet<string> | 'all';
  /**
   * `capability@prompt_version` pairs the API refused in native mode (for example "The compiled
   * grammar is too large", seen for plan_edit p2 on staging, 27 Nov 2026). They stay on the legacy
   * mode for the life of the process, so a refused schema costs one extra call, not one per run.
   */
  private readonly nativeRefused = new Set<string>();

  constructor(apiKey: string, fetchImpl: FetchLike = fetch, options: AnthropicOptions = {}) {
    this.native = nativeSchemaCapabilities(options.nativeSchema);
    this.client = new Anthropic({
      apiKey,
      baseURL: BASE_URL,
      maxRetries: 0,
      timeout: ANTHROPIC_SAFETY.timeoutMs,
      fetch: anthropicFetch(ANTHROPIC_SAFETY, fetchImpl),
    });
  }

  analyseImage(req: StructuredRequest): Promise<StructuredResult> {
    return this.structured(req);
  }

  generateText(req: StructuredRequest): Promise<StructuredResult> {
    return this.structured(req);
  }

  editImage(_req: ImageEditRequest): Promise<ImageResult> {
    return Promise.reject(new AiProviderError('refused', 'unsupported_operation'));
  }

  /** Whether this capability uses native structured output (AI3-01, gated per capability). */
  usesNativeSchema(capability: string): boolean {
    return this.native === 'all' || this.native.has(capability);
  }

  private async structured(req: StructuredRequest): Promise<StructuredResult> {
    const refusedKey = `${req.capability}@${req.prompt_version}`;
    if (this.usesNativeSchema(req.capability) && !this.nativeRefused.has(refusedKey)) {
      let schema: Record<string, unknown> | undefined;
      try {
        schema = toStrictSchema(req.schema);
      } catch (err) {
        if (!(err instanceof UnsupportedSchemaError)) throw err;
      }
      if (schema) {
        try {
          return await this.call(req, schema);
        } catch (err) {
          // A 400 in native mode is most likely the schema; the legacy mode is retried once.
          if (!(err instanceof AiProviderError) || err.kind !== 'bad_request') throw err;
          this.nativeRefused.add(refusedKey);
        }
      }
    }
    return this.call(req, undefined);
  }

  private async call(
    req: StructuredRequest,
    nativeSchema: Record<string, unknown> | undefined,
  ): Promise<StructuredResult> {
    const started = Date.now();
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await this.client.beta.messages.create({
        model: req.model_id,
        max_tokens: req.max_output_tokens + THINKING_HEADROOM,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: nativeSchema
          ? { effort: 'medium', format: { type: 'json_schema', schema: nativeSchema } }
          : { effort: 'medium' },
        system: nativeSchema ? nativeSystemPrompt(req) : systemPrompt(req),
        messages: [{ role: 'user', content: userContent(req) }],
      } as Anthropic.Beta.MessageCreateParamsNonStreaming);
    } catch (err) {
      throw toProviderError(err);
    }
    if (message.stop_reason === 'refusal') throw new AiProviderError('policy', 'provider_refusal');
    if (message.stop_reason === 'max_tokens') throw new AiProviderError('malformed', 'truncated');
    const text = message.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join('');
    return {
      output: parseJsonReply(text),
      usage: {
        tokens_in: message.usage.input_tokens,
        tokens_out: message.usage.output_tokens,
        images_out: 0,
      },
      provider: ANTHROPIC_ADAPTER,
      model_id: message.model,
      region: 'global',
      latency_ms: Date.now() - started,
    };
  }

  estimate(
    op: AiOperation,
    req: StructuredRequest | ImageEditRequest | SegmentRequest,
  ): CostEstimate {
    if (op === 'editImage' || op === 'segment')
      return { paise: 0, basis: 'anthropic: image editing and segmentation not offered' };
    const r = req as StructuredRequest;
    const price = PRICES[r.model_id] ?? PRICES[ANTHROPIC_PRICE_FALLBACK_MODEL]!;
    // About 4 characters a token for text; an image costs about width x height / 750 tokens.
    const imageTokens = r.images.reduce(
      (n, img) => n + Math.ceil((img.width * img.height) / 750),
      0,
    );
    const tokensIn = Math.ceil((r.system.length + r.user_text.length) / 4) + imageTokens;
    const tokensOut = r.max_output_tokens + THINKING_HEADROOM;
    const usd = (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
    return {
      paise: Math.ceil(usd * inrPerUsd() * 100),
      basis: `anthropic ${r.model_id}: USD ${price.input}/${price.output} per M tokens in/out (pricing page, read 20 Nov 2026) at ${fxBasis()}; upper estimate`,
    };
  }

  async health(): Promise<{ ok: boolean; latency_ms: number }> {
    const started = Date.now();
    try {
      await this.client.models.retrieve(ANTHROPIC_HEALTH_MODEL);
      return { ok: true, latency_ms: Date.now() - started };
    } catch {
      return { ok: false, latency_ms: Date.now() - started };
    }
  }
}
