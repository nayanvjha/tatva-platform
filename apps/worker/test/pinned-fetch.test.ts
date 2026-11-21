import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import type { RequestOptions } from 'node:https';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { safeFetch } from '@tatva/ai';
import { AiProviderError, type ProviderSafety } from '@tatva/contracts';
import {
  createPinnedFetch,
  isPublicAddress,
  resolvePinned,
  type LookupAll,
  type RequestImpl,
} from '../src/catalogue/pinned-fetch';

/** EC-020 (D-EC-2002): server-side supplier fetches resolve once and refuse private addresses. */

const answer =
  (...addresses: string[]): LookupAll =>
  () =>
    Promise.resolve(
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );

function fakeRequest(status: number, body: string, headers: Record<string, string> = {}) {
  const calls: RequestOptions[] = [];
  const request: RequestImpl = (options, callback) => {
    calls.push(options);
    const req = new EventEmitter() as unknown as ClientRequest;
    (req as unknown as { end: () => void }).end = () => {
      const res = new PassThrough() as unknown as IncomingMessage;
      res.statusCode = status;
      res.headers = headers;
      callback(res);
      (res as unknown as PassThrough).end(body);
    };
    return req;
  };
  return { request, calls };
}

const SAFETY: ProviderSafety = {
  baseUrls: ['https://feeds.example.in/tatva/'],
  followRedirects: false,
  maxResponseBytes: 1024,
  timeoutMs: 2_000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.9',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fe80::1',
    'fd00:ec2::254',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '64:ff9b::a00:1',
    '2002:a00:1::1',
    'not-an-ip',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each(['93.184.215.14', '8.8.8.8', '2606:4700:4700::1111'])('allows %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

describe('resolvePinned', () => {
  it('refuses a public-looking name that resolves to loopback', async () => {
    await expect(resolvePinned('127.0.0.1.nip.io', answer('127.0.0.1'))).rejects.toMatchObject({
      kind: 'refused',
      message: 'private_address',
    });
  });

  it('refuses when any one of the answers is private', async () => {
    await expect(
      resolvePinned('feeds.example.in', answer('93.184.215.14', '10.0.0.5')),
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('refuses an IP literal host that is private, without a lookup', async () => {
    await expect(resolvePinned('[::1]')).rejects.toMatchObject({ kind: 'refused' });
    await expect(resolvePinned('169.254.169.254')).rejects.toMatchObject({ kind: 'refused' });
  });

  it('a failed lookup is unavailable, not refused', async () => {
    const failing: LookupAll = () => Promise.reject(new Error('ENOTFOUND'));
    await expect(resolvePinned('feeds.example.in', failing)).rejects.toMatchObject({
      kind: 'unavailable',
      message: 'dns_failed',
    });
  });

  it('pins the first public answer', async () => {
    await expect(
      resolvePinned('feeds.example.in', answer('93.184.215.14', '93.184.215.15')),
    ).resolves.toEqual({ address: '93.184.215.14', family: 4 });
  });
});

describe('createPinnedFetch', () => {
  it('connects to the checked address and keeps the host name for TLS', async () => {
    const { request, calls } = fakeRequest(200, 'sku,name\n1,Bed\n', {
      'content-type': 'text/csv',
    });
    const fetcher = createPinnedFetch({ lookup: answer('93.184.215.14'), request });
    const res = await fetcher('https://feeds.example.in/tatva/feed.csv?x=1', { method: 'GET' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('sku,name\n1,Bed\n');
    const opts = calls[0]!;
    expect(opts.hostname).toBe('feeds.example.in');
    expect(opts.servername).toBe('feeds.example.in');
    expect(opts.path).toBe('/tatva/feed.csv?x=1');
    // The socket's own lookup answers with the pinned address only.
    const seen: unknown[] = [];
    (opts.lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void)(
      'feeds.example.in',
      {},
      (...args) => seen.push(args),
    );
    expect(seen[0]).toEqual([null, '93.184.215.14', 4]);
    (opts.lookup as unknown as (h: string, o: object, cb: (...a: unknown[]) => void) => void)(
      'feeds.example.in',
      { all: true },
      (...args) => seen.push(args),
    );
    expect(seen[1]).toEqual([null, [{ address: '93.184.215.14', family: 4 }]]);
  });

  it('never opens a connection to a private address', async () => {
    const { request, calls } = fakeRequest(200, 'x');
    const fetcher = createPinnedFetch({ lookup: answer('10.0.0.5'), request });
    await expect(fetcher('https://feeds.example.in/tatva/feed.csv', {})).rejects.toBeInstanceOf(
      AiProviderError,
    );
    expect(calls).toHaveLength(0);
  });

  it('refuses plain http and writes', async () => {
    const { request } = fakeRequest(200, 'x');
    const fetcher = createPinnedFetch({ lookup: answer('93.184.215.14'), request });
    await expect(fetcher('http://feeds.example.in/tatva/', {})).rejects.toMatchObject({
      kind: 'refused',
    });
    await expect(
      fetcher('https://feeds.example.in/tatva/', { method: 'POST' }),
    ).rejects.toMatchObject({ kind: 'refused' });
  });

  it('through safeFetch: a private answer stays "refused" and a redirect is never followed', async () => {
    const privateFetch = createPinnedFetch({
      lookup: answer('127.0.0.1'),
      request: fakeRequest(200, 'x').request,
    });
    await expect(
      safeFetch('https://feeds.example.in/tatva/feed.csv', {}, SAFETY, privateFetch),
    ).rejects.toMatchObject({ kind: 'refused', message: 'private_address' });

    const redirect = fakeRequest(302, '', { location: 'http://169.254.169.254/latest/' });
    const redirectFetch = createPinnedFetch({
      lookup: answer('93.184.215.14'),
      request: redirect.request,
    });
    await expect(
      safeFetch('https://feeds.example.in/tatva/feed.csv', {}, SAFETY, redirectFetch),
    ).rejects.toMatchObject({ kind: 'refused', message: 'redirect_refused' });
    expect(redirect.calls).toHaveLength(1);
  });
});
