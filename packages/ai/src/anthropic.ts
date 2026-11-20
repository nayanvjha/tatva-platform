import Anthropic from '@anthropic-ai/sdk';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageResult,
  type ProviderSafety,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { safeFetch, type FetchLike } from './http';

/**
 * EC-009a (Claude): the first real adapter. Text and image understanding through the Anthropic
 * Messages API (`room_analysis`, `design_brief`, `moodboard`, the assistant, the plan and pro
 * capabilities). Claude does not make images, so `editImage` (`room_redesign`, `plan_render`) is
 * refused and those routes stay on another provider. Every call goes through `safeFetch` (21/04
 * section 6.3): the SDK's own fetch is replaced, retries are off (J-30 owns retry and failover), and
 * errors leave as `AiProviderError` kinds, never provider text.
 */
export const ANTHROPIC_ADAPTER = 'anthropic';

/** The model a route uses unless `ai.routes` names another. */
export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5';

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
 * Price lines (USD per million tokens) from the Anthropic pricing page, read 20 Nov 2026, converted at
 * 95.71 rupees per US dollar (the rate in the Year-1 Technology Budget v2.0). Estimates only; the
 * provider's invoice is the record. A model not listed is estimated at the Opus 5.5 line.
 */
const PRICES: Readonly<Record<string, { input: number; output: number }>> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
const RUPEES_PER_USD = 95.71;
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
    if (status === 413) return new AiProviderError('oversize', 'provider_413');
    if (status === 529 || status >= 500)
      return new AiProviderError('unavailable', `provider_${status}`);
    return new AiProviderError('refused', `provider_${status}`);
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

function systemPrompt(req: StructuredRequest): string {
  return [
    req.system,
    'Answer with one JSON object only, with no text before or after it.',
    `The object must match this JSON schema:\n${JSON.stringify(req.schema)}`,
  ].join('\n\n');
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
  private readonly client: Anthropic;

  constructor(apiKey: string, fetchImpl: FetchLike = fetch) {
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

  private async structured(req: StructuredRequest): Promise<StructuredResult> {
    const started = Date.now();
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await this.client.beta.messages.create({
        model: req.model_id,
        max_tokens: req.max_output_tokens + THINKING_HEADROOM,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium' },
        system: systemPrompt(req),
        messages: [{ role: 'user', content: userContent(req) }],
      });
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

  estimate(op: AiOperation, req: StructuredRequest | ImageEditRequest): CostEstimate {
    if (op === 'editImage') return { paise: 0, basis: 'anthropic: image editing not offered' };
    const r = req as StructuredRequest;
    const price = PRICES[r.model_id] ?? PRICES[ANTHROPIC_DEFAULT_MODEL]!;
    // About 4 characters a token for text; an image costs about width x height / 750 tokens.
    const imageTokens = r.images.reduce(
      (n, img) => n + Math.ceil((img.width * img.height) / 750),
      0,
    );
    const tokensIn = Math.ceil((r.system.length + r.user_text.length) / 4) + imageTokens;
    const tokensOut = r.max_output_tokens + THINKING_HEADROOM;
    const usd = (tokensIn * price.input + tokensOut * price.output) / 1_000_000;
    return {
      paise: Math.ceil(usd * RUPEES_PER_USD * 100),
      basis: `anthropic ${r.model_id}: USD ${price.input}/${price.output} per M tokens in/out (pricing page, read 20 Nov 2026) at 95.71 INR/USD; upper estimate`,
    };
  }

  async health(): Promise<{ ok: boolean; latency_ms: number }> {
    const started = Date.now();
    try {
      await this.client.models.retrieve(ANTHROPIC_DEFAULT_MODEL);
      return { ok: true, latency_ms: Date.now() - started };
    } catch {
      return { ok: false, latency_ms: Date.now() - started };
    }
  }
}
