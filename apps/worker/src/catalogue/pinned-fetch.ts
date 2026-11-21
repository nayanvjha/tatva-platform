import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpsRequest, type RequestOptions } from 'node:https';
import type { IncomingMessage, ClientRequest } from 'node:http';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { AiProviderError } from '@tatva/contracts';
import type { FetchLike } from '@tatva/ai';

/**
 * EC-020 (D-EC-2002): the network call for server-side supplier fetches (J-40 feeds and product
 * photos). It closes the gap left by EC-005's name checks (D-EC-0504): a public-looking name such as
 * `feeds.example.in` can still resolve to a private, loopback, link-local or cloud metadata
 * address. So each request:
 *
 * 1. resolves the host once (all addresses);
 * 2. refuses the request if ANY address is not a public unicast address (a name that answers with
 *    one public and one private address is refused, so a second lookup cannot pick the private one);
 * 3. connects to the first resolved address only (the socket's own lookup is replaced, so there is
 *    no second DNS answer to race), while TLS still checks the certificate against the host name;
 * 4. never follows a redirect: a 3xx is handed back as is and `safeFetch` refuses it, so a redirect
 *    target is never fetched at all (stricter than re-checking it).
 *
 * https only; the URL rules (under the source's fetch address, named host) are checked earlier by
 * `safeFetch` and `fetchAllowed`.
 */

// Two lists: Node matches an IPv4 address against IPv4-mapped IPv6 rules, so one shared list
// would block every IPv4 address once `::ffff:0:0/96` is in it.
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, including the 169.254.169.254 metadata address
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved and broadcast
] as const) {
  BLOCKED_V4.addSubnet(net, bits, 'ipv4');
}
for (const [net, bits] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['::ffff:0:0', 96], // IPv4-mapped (a public name has no reason to answer with one)
  ['64:ff9b::', 96], // NAT64, embeds an IPv4 address
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4, embeds an IPv4 address
  ['fc00::', 7], // unique local, including fd00:ec2::254 (a cloud metadata address)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // old site-local
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED_V6.addSubnet(net, bits, 'ipv6');
}

/** Whether a literal address is a public unicast address Tatva's server may connect to. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !BLOCKED_V4.check(address, 'ipv4');
  if (family === 6) return !BLOCKED_V6.check(address, 'ipv6');
  return false;
}

export type LookupAll = (host: string) => Promise<LookupAddress[]>;
export type RequestImpl = (
  options: RequestOptions,
  callback: (res: IncomingMessage) => void,
) => ClientRequest;

const lookupAll: LookupAll = (host) =>
  new Promise((resolve, reject) => {
    dnsLookup(host, { all: true, verbatim: true }, (err, addresses) =>
      err ? reject(err) : resolve(addresses),
    );
  });

/** Resolves the host and returns the one address to connect to, or throws `refused`. */
export async function resolvePinned(host: string, lookup: LookupAll = lookupAll) {
  const bare = host.startsWith('[') ? host.slice(1, -1) : host;
  if (isIP(bare)) {
    if (!isPublicAddress(bare)) throw new AiProviderError('refused', 'private_address');
    return { address: bare, family: isIP(bare) };
  }
  let addresses: LookupAddress[];
  try {
    addresses = await lookup(bare);
  } catch {
    throw new AiProviderError('unavailable', 'dns_failed');
  }
  if (addresses.length === 0) throw new AiProviderError('unavailable', 'dns_failed');
  if (addresses.some((a) => !isPublicAddress(a.address))) {
    throw new AiProviderError('refused', 'private_address');
  }
  const first = addresses[0]!;
  return { address: first.address, family: first.family };
}

function headerRecord(init: RequestInit): Record<string, string> {
  const out: Record<string, string> = {};
  new Headers(init.headers ?? {}).forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

/** A `FetchLike` that pins each request to its checked address. GET and HEAD only. */
export function createPinnedFetch(
  deps: { lookup?: LookupAll; request?: RequestImpl } = {},
): FetchLike {
  const request = deps.request ?? httpsRequest;
  return async (url, init) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') throw new AiProviderError('refused', 'scheme_not_allowed');
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      throw new AiProviderError('refused', 'method_not_allowed');
    }
    const pinned = await resolvePinned(parsed.hostname, deps.lookup);
    const signal = init.signal ?? undefined;
    return new Promise<Response>((resolve, reject) => {
      const req = request(
        {
          protocol: 'https:',
          hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
          port: parsed.port ? Number(parsed.port) : 443,
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers: headerRecord(init),
          servername: isIP(parsed.hostname) ? undefined : parsed.hostname,
          // The socket never asks DNS again: it connects to the address checked above.
          lookup: ((_host: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) => {
            if (opts?.all) cb(null, [{ address: pinned.address, family: pinned.family }]);
            else cb(null, pinned.address, pinned.family);
          }) as unknown as RequestOptions['lookup'],
          signal,
          agent: false,
        },
        (res) => {
          const headers = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) value.forEach((v) => headers.append(key, v));
            else if (value !== undefined) headers.set(key, value);
          }
          const status = res.statusCode ?? 502;
          const noBody = method === 'HEAD' || status === 204 || status === 304;
          if (noBody) res.resume();
          resolve(
            new Response(
              noBody ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>),
              { status, headers },
            ),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });
  };
}

/** The default network call for J-40 fetches. */
export const pinnedFetch: FetchLike = createPinnedFetch();
