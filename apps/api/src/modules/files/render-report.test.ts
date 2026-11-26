import { describe, expect, it } from 'vitest';
import { scrubRenderError } from './files.controller';

describe('RR-9: render report error text', () => {
  it('removes addresses, signed paths and signature parameters before logging', () => {
    const id = '0b6c7c3e-8a8f-4a57-9f55-2f8a3e3f9a11';
    const out = scrubRenderError(
      `Could not load https://api.example.test/api/v1/files/${id}/content?variant=display&exp=1795721132&sig=${'a'.repeat(64)} (code -1100); also /files/${id}/content?variant=thumb&exp=1&sig=ff and X-Amz-Signature=abc123 token=xyz`,
    )!;
    expect(out).not.toMatch(/https?:/);
    expect(out).not.toContain('a'.repeat(64));
    expect(out).not.toContain('/content?');
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('xyz');
    expect(out).toContain('(code -1100)');
  });

  it('keeps plain error text and an absent error as they are', () => {
    expect(scrubRenderError('The operation couldn’t be completed. (NSURLErrorDomain error -1001.)')).toBe(
      'The operation couldn’t be completed. (NSURLErrorDomain error -1001.)',
    );
    expect(scrubRenderError(undefined)).toBeUndefined();
  });
});
