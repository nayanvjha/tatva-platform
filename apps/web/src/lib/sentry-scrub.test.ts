import { randomBytes } from 'node:crypto';
import * as Sentry from '@sentry/nextjs';
import { afterAll, describe, expect, it } from 'vitest';
import { sentryOptions } from '../sentry-options';
import {
  isReportable,
  routeTemplate,
  sampleRate,
  scrubText,
  scrubWebEvent,
  sentryIngestOrigin,
} from './sentry-scrub';

/** G-03 task 11 and section 8: web error reports carry no token, phone, cookie, query or name. */
const token = randomBytes(32).toString('base64url');

describe('route templates, not raw addresses', () => {
  it('replaces share tokens, ids, slugs and image paths', () => {
    expect(routeTemplate(`https://tatva.in/shared/room/${token}?utm=1`)).toBe(
      '/shared/room/[token]',
    );
    expect(routeTemplate(`/studio/plan/shared/${token}`)).toBe('/studio/plan/shared/[token]');
    expect(routeTemplate(`/shared/design/${token}`)).toBe('/shared/design/[token]');
    expect(routeTemplate('/professionals/asha-rao-interiors')).toBe('/professionals/[slug]');
    expect(
      routeTemplate('/projects/0b2f1c5e-8a1d-4c39-9f0e-2d6c3a1b4e5f?tab=plans#x'),
    ).toBe('/projects/[id]');
    expect(routeTemplate('/images/0b2f1c5e-8a1d-4c39-9f0e-2d6c3a1b4e5f/display')).toBe(
      '/images/[fileId]/[variant]',
    );
  });
});

describe('free text', () => {
  it('cuts tokens, phones, e-mails, signed links and digit runs', () => {
    const text = scrubText(
      `failed for ${token} call +91 98765 43210 or 9876543210, mail a.b@x.in, ` +
        `see https://bucket.s3.amazonaws.com/f/a.jpg?X-Amz-Signature=abc123 and order 12345678`,
    );
    expect(text).not.toContain(token);
    expect(text).not.toMatch(/98765|43210|9876543210/);
    expect(text).not.toContain('a.b@x.in');
    expect(text).not.toContain('X-Amz-Signature');
    expect(text).not.toContain('12345678');
  });
});

describe('the event filter', () => {
  it('drops not-found and redirect signals and anything below 500', () => {
    const nf = { exception: { values: [{ type: 'Error', value: 'NEXT_HTTP_ERROR_FALLBACK;404' }] } };
    expect(isReportable(nf)).toBe(false);
    expect(isReportable({ exception: { values: [{ value: 'NEXT_REDIRECT' }] } })).toBe(false);
    expect(isReportable({ message: 'x' }, 404)).toBe(false);
    expect(isReportable({ message: 'x' }, 500)).toBe(true);
  });

  it('removes request bodies, cookies, headers, query, user and extra', () => {
    const e = scrubWebEvent({
      message: `Boom ${token}`,
      transaction: `/shared/room/${token}`,
      user: { id: 'u', username: 'Asha Rao' },
      server_name: 'builder-01.local',
      extra: { phone: '9876543210' },
      request: {
        url: `https://tatva.in/shared/room/${token}?a=b`,
        cookies: { '__Host-tatva_member': 's' },
        headers: { cookie: 'x' },
        query_string: 'a=b',
        data: { name: 'Asha Rao' },
      },
      breadcrumbs: [{ category: 'fetch', data: { url: `/api/v1/rooms/shared/${token}` } }],
      contexts: { browser: { name: 'Chrome' }, response: { status_code: 500 } },
    })!;
    const json = JSON.stringify(e);
    expect(json).not.toContain(token);
    expect(json).not.toContain('Asha');
    expect(json).not.toContain('9876543210');
    expect(json).not.toContain('tatva_member');
    expect(json).not.toContain('builder-01');
    expect(e.request).toEqual({ url: '/shared/room/[token]' });
    expect(e.contexts).toEqual({ browser: { name: 'Chrome' } });
  });

  it('reads the ingest origin and the sample rate safely', () => {
    expect(sentryIngestOrigin('https://key@o1.ingest.sentry.io/2')).toBe(
      'https://o1.ingest.sentry.io',
    );
    expect(sentryIngestOrigin('not a dsn')).toBeNull();
    expect(sentryIngestOrigin(undefined)).toBeNull();
    expect(sampleRate('0.25')).toBe(0.25);
    expect(sampleRate('7')).toBe(1);
    expect(sampleRate(undefined)).toBe(1);
  });
});

describe('a thrown error through the real SDK and a test transport (acceptance 4)', () => {
  const sent: string[] = [];
  afterAll(async () => {
    await Sentry.close();
  });

  it('reaches the transport scrubbed', async () => {
    Sentry.init({
      ...sentryOptions('https://public@o0.ingest.sentry.io/0', { appEnv: 'test' }),
      defaultIntegrations: false,
      transport: () => ({
        send: (envelope: unknown) => {
          sent.push(JSON.stringify(envelope));
          return Promise.resolve({});
        },
        flush: () => Promise.resolve(true),
      }),
    });
    Sentry.setUser({ id: 'u1', username: 'Asha Rao' });
    Sentry.captureException(
      new Error(`could not open /shared/room/${token} for 9876543210`),
    );
    await Sentry.flush(2000);
    expect(sent.length).toBe(1);
    const body = sent[0]!;
    expect(body).toContain('could not open');
    expect(body).not.toContain(token);
    expect(body).not.toContain('9876543210');
    expect(body).not.toContain('Asha Rao');
  });
});
