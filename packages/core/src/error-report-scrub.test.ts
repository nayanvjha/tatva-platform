import { describe, expect, it } from 'vitest';
import { pathOnly, scrubReportEvent, scrubReportText } from './error-report-scrub';

/** MVP-T30: one scrubber for the API, the worker and the phone. */
describe('error report scrubbing', () => {
  it('drops the request body, cookies, headers, query and user; keeps the path', () => {
    const out = scrubReportEvent({
      request: {
        url: 'https://api.tatva.test/api/v1/ai/runs?prompt=canary-query#x',
        method: 'POST',
        data: { instruction: 'canary-prompt-text' },
        cookies: { s: 'canary-cookie' },
        headers: { authorization: 'Bearer canary-token' },
        query_string: 'prompt=canary-query',
        env: { HOME: 'canary-env' },
      },
      user: { phone: '+919876543210' },
      extra: { note: 'canary-extra' },
    });
    const s = JSON.stringify(out);
    for (const c of [
      'canary-query',
      'canary-prompt-text',
      'canary-cookie',
      'canary-token',
      'canary-env',
      '9876543210',
      'canary-extra',
    ])
      expect(s).not.toContain(c);
    expect(out.request?.url).toBe('https://api.tatva.test/api/v1/ai/runs');
    expect(out.request?.method).toBe('POST');
  });

  it('cuts phones, e-mails, tokens and query strings from messages, exceptions and breadcrumbs', () => {
    const out = scrubReportEvent({
      message: 'Failed for +91 98765 43210 and asha@example.com',
      exception: {
        values: [
          {
            value: `GET https://files.tatva.test/x.jpg?X-Amz-Signature=abc failed for ${'a'.repeat(43)}`,
            stacktrace: { frames: [{ vars: { phone: '9876543210' } }] },
          },
        ],
      },
      breadcrumbs: [
        {
          category: 'fetch',
          message: 'order 12345678 sent',
          data: {
            url: 'https://api.tatva.test/api/v1/me?phone=9876543210',
            method: 'GET',
            status_code: 500,
            body: 'canary-body',
          },
        },
        { category: 'studio.detail', data: { error_code: 'NOT_FOUND' } },
      ],
    });
    const s = JSON.stringify(out);
    for (const c of [
      '98765',
      'asha@example.com',
      'X-Amz-Signature',
      'a'.repeat(43),
      '12345678',
      'canary-body',
    ])
      expect(s).not.toContain(c);
    expect(out.message).toBe('Failed for [number] and [email]');
    expect(out.breadcrumbs?.[0]?.data).toEqual({
      method: 'GET',
      status_code: 500,
      url: 'https://api.tatva.test/api/v1/me',
    });
    expect(out.breadcrumbs?.[1]?.data).toEqual({ error_code: 'NOT_FOUND' });
    expect(out.breadcrumbs?.[0]?.category).toBe('fetch');
  });

  it('keeps ids and short words, and paths without a query', () => {
    expect(scrubReportText('run 6f1c2e10-1b2a-4c3d-8e9f-0a1b2c3d4e5f failed: TIMEOUT')).toBe(
      'run 6f1c2e10-1b2a-4c3d-8e9f-0a1b2c3d4e5f failed: TIMEOUT',
    );
    expect(pathOnly('/a/b?c=1#d')).toBe('/a/b');
  });
});
