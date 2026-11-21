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
