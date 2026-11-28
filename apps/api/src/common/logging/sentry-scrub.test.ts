import type { ErrorEvent } from '@sentry/node';
import { describe, expect, it } from 'vitest';
import { scrubSentryEvent } from './sentry-scrub';

describe('Sentry scrubbing (10 §10.1, MSG-018)', () => {
  it('drops the body, cookies, headers and query of a messaging request', () => {
    const event = {
      type: undefined,
      request: {
        url: 'https://api.tatva.test/api/v1/conversations/c1/messages',
        method: 'POST',
        data: { body: 'canary-message-text call me', url: 'https://meet.google.com/canary-link' },
        cookies: { session: 'test-only-cookie' },
        headers: { authorization: 'Bearer test-only-token' },
        query_string: 'since=2026-10-25',
      },
    } as unknown as ErrorEvent;
    const out = JSON.stringify(scrubSentryEvent(event));
    for (const secret of [
      'canary-message-text',
      'canary-link',
      'test-only-cookie',
      'test-only-token',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('/api/v1/conversations/c1/messages');
  });
  it('drops Tatva AI prompt text, image bytes and provider JSON from a Tatva AI request (prompt 09 AC-7)', () => {
    const event = {
      type: undefined,
      request: {
        url: 'https://api.tatva.test/api/v1/ai/runs',
        method: 'POST',
        data: {
          params: { instruction: 'canary-prompt-text' },
          image: 'Y2FuYXJ5LWltYWdlLWJ5dGVz',
          provider_response: '{"candidates":[{"content":"canary-provider-json"}]}',
        },
        headers: { 'idempotency-key': 'canary-idem' },
        query_string: 'prompt=canary-query',
      },
    } as unknown as ErrorEvent;
    const out = JSON.stringify(scrubSentryEvent(event));
    for (const secret of [
      'canary-prompt-text',
      'Y2FuYXJ5LWltYWdlLWJ5dGVz',
      'canary-provider-json',
      'canary-idem',
      'canary-query',
    ])
      expect(out).not.toContain(secret);
    expect(out).toContain('/api/v1/ai/runs');
  });
});
