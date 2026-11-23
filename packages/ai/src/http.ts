import { AiProviderError, type ProviderSafety } from '@tatva/contracts';

/**
 * The HTTP layer every real adapter uses (21/04 section 6.3, 21/10 section 6, prompt 09 section 10
 * item 2): allowlisted base URLs, no redirects, a response size cap, a per-call timeout, TLS except on
 * loopback. Errors carry a kind, never provider text.
 */

export interface SafeResponse {
  status: number;
  headers: Headers;
  body: Uint8Array;
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/** Throws `refused` unless the URL is under an allowlisted base and the scheme is allowed. */
export function checkUrl(url: string, safety: ProviderSafety): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new AiProviderError('refused', 'invalid_url');
  }
  if (!safety.baseUrls.some((base) => url.startsWith(base))) {
    throw new AiProviderError('refused', 'url_not_allowlisted');
  }
  if (parsed.protocol === 'http:') {
    if (!(safety.allowLoopbackHttp && isLoopback(parsed.hostname))) {
      throw new AiProviderError('refused', 'plain_http_not_allowed');
    }
  } else if (parsed.protocol !== 'https:') {
    throw new AiProviderError('refused', 'scheme_not_allowed');
  }
  return parsed;
}

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > max) throw new AiProviderError('oversize', 'response_too_large');
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new AiProviderError('oversize', 'response_too_large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** One provider call under the safety rules. Maps 429 and 5xx to retryable kinds. */
export async function safeFetch(
  url: string,
  init: RequestInit,
  safety: ProviderSafety,
  fetchImpl: FetchLike = fetch,
): Promise<SafeResponse> {
  checkUrl(url, safety);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), safety.timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, redirect: 'manual', signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    if (controller.signal.aborted) throw new AiProviderError('timeout', 'provider_timeout');
    // A network call that refuses on its own (EC-020 pinned fetch: a private address) keeps its kind.
    if (err instanceof AiProviderError) throw err;
    throw new AiProviderError('unavailable', err instanceof Error ? err.name : 'network');
  }
  try {
    if (res.status >= 300 && res.status < 400)
      throw new AiProviderError('refused', 'redirect_refused');
    if (res.status === 429) throw new AiProviderError('rate_limited', 'provider_429');
    if (res.status >= 500) throw new AiProviderError('unavailable', `provider_${res.status}`);
    const body = await readCapped(res, safety.maxResponseBytes);
    return { status: res.status, headers: res.headers, body };
  } catch (err) {
    if (controller.signal.aborted && !(err instanceof AiProviderError)) {
      throw new AiProviderError('timeout', 'provider_timeout');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * ARD 03B (debt 6): words a provider uses when a 400 is about the image itself (unsupported,
 * corrupt, too small, unreadable, content). The body is only matched here; it never enters an
 * error message or a log.
 */
const IMAGE_WORD = /\b(image|photo|picture|mask)s?\b/i;
const PROBLEM_WORD =
  /\b(invalid|unsupported|corrupt\w*|too small|too large|could not|cannot|can't|unable|decode|process|format|dimensions?|unreadable|content|safety)\b/i;
const IMAGE_PROBLEM = { test: (t: string) => IMAGE_WORD.test(t) && PROBLEM_WORD.test(t) };

/**
 * Maps a provider's 4xx status to an `AiProviderError` (ARD 03B, E3); null for 2xx. 429 and 5xx are
 * mapped by `safeFetch` before this runs. 400 about the image is `input_rejected`; other 400, 404
 * (unknown model), 422 and other 4xx are `bad_request`; 401 and 403 are `refused` (the key is not
 * allowed: "not set up" is the honest member message); 402 is `unavailable` (`provider_402`, for
 * example Gemini prepay at a zero balance); 413 is `oversize`.
 */
export function statusError(status: number, body?: Uint8Array | string): AiProviderError | null {
  if (status < 400) return null;
  if (status === 401 || status === 403) return new AiProviderError('refused', `provider_${status}`);
  if (status === 402) return new AiProviderError('unavailable', 'provider_402');
  if (status === 413) return new AiProviderError('oversize', 'provider_413');
  if (status === 400) {
    const text =
      typeof body === 'string'
        ? body
        : body
          ? new TextDecoder().decode(body.subarray(0, 4096))
          : '';
    if (IMAGE_PROBLEM.test(text))
      return new AiProviderError('input_rejected', 'provider_400_image');
    return new AiProviderError('bad_request', 'provider_400');
  }
  return new AiProviderError('bad_request', `provider_${status}`);
}

/** Input photos are our own signed storage links; they are read with this cap and timeout. */
export const MAX_INPUT_IMAGE_BYTES = 15 * 1024 * 1024;
const INPUT_TIMEOUT_MS = 30_000;

/**
 * Reads one of our own signed image links (https, or http only on Railway's private network) with a
 * 15 MB cap and a 30 s timeout; failures are `unavailable`, `oversize` or `timeout`. Shared by the
 * image adapters (Gemini, OpenAI) since ARD 03B.
 */
export async function readSignedInput(url: string, fetchImpl: FetchLike): Promise<Uint8Array> {
  let parsed: URL;
  try {
    parsed = new URL(url);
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
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!res.ok) throw new AiProviderError('unavailable', `input_${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_INPUT_IMAGE_BYTES)
      throw new AiProviderError('oversize', 'input_too_large');
    return buf;
  } catch (err) {
    if (err instanceof AiProviderError) throw err;
    if (controller.signal.aborted) throw new AiProviderError('timeout', 'input_timeout');
    throw new AiProviderError('unavailable', 'input_network');
  } finally {
    clearTimeout(timer);
  }
}
