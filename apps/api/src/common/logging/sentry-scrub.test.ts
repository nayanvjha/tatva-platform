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
});
