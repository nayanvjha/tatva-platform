import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_POLICY_LEVELS, AI_POLICY_RULES, queueAgeText } from './ai-policy';

/** Scenario 2 W1.03: the console policy matches the repo page; the queue age reads plainly. */
const doc = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', 'docs', 'ai', 'tatva-ai-rules-policy.md'),
  'utf8',
);

describe('Tatva AI rules policy (W1.03)', () => {
  it('the console shows the same rules as docs/ai/tatva-ai-rules-policy.md, each with a test', () => {
    const titles = [...doc.matchAll(/^\d\. \*\*(.+?)\*\*/gm)].map((m) => m[1]);
    expect(AI_POLICY_RULES.map((r) => r.title)).toEqual(titles);
    for (const r of AI_POLICY_RULES) expect(doc).toContain(r.test.split('/').pop()!);
  });

  it('names the same four levels as the repo page', () => {
    for (const l of AI_POLICY_LEVELS)
      expect(doc).toContain(l.label.replace(/^Level (\d): /, '$1. '));
  });

  it('AC-07: the page stays short (one printed page) and has three to five rules', () => {
    expect(AI_POLICY_RULES.length).toBeGreaterThanOrEqual(3);
    expect(AI_POLICY_RULES.length).toBeLessThanOrEqual(5);
    expect(doc.split(/\s+/).length).toBeLessThan(650);
    expect(doc).not.toMatch(/—/);
  });

  it('AC-05: an empty queue says "No items waiting"', () => {
    expect(queueAgeText(null, () => '0 h')).toBe('No items waiting');
    expect(queueAgeText('2026-11-30T00:00:00Z', () => '6 h')).toBe('Oldest item waiting: 6 h');
  });
});
