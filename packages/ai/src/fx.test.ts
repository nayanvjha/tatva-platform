import { afterEach, describe, expect, it } from 'vitest';
import { AnthropicAdapter } from './anthropic';
import { INR_PER_USD_FIXTURE, inrPerUsd, setInrPerUsd } from './fx';

/** G-24 (TD-22): every estimate converts at the rate from settings, not a constant in the adapter. */
describe('INR per USD from settings', () => {
  afterEach(() => setInrPerUsd(INR_PER_USD_FIXTURE));
  it('changes every estimate and its basis line, and ignores a broken value', () => {
    setInrPerUsd(100);
    expect(inrPerUsd()).toBe(100);
    setInrPerUsd(Number.NaN);
    setInrPerUsd(0);
    setInrPerUsd(5000);
    expect(inrPerUsd()).toBe(100);
  });
  it('reaches the adapter estimate', () => {
    const a = new AnthropicAdapter({
      apiKey: 'test',
      baseUrl: 'https://api.anthropic.com',
    } as never);
    const req = {
      capability: 'design_brief',
      model_id: 'claude-sonnet-5-5',
      prompt_version: 'p1',
      system: 's',
      user_text: 'x'.repeat(4000),
      schema: {},
      images: [],
      max_output_tokens: 1000,
    } as never;
    const at = (rate: number) => {
      setInrPerUsd(rate);
      return a.estimate('generateText', req);
    };
    const low = at(50);
    const high = at(100);
    expect(high.paise).toBeGreaterThan(low.paise);
    expect(high.basis).toContain('100 INR/USD');
  });
});
