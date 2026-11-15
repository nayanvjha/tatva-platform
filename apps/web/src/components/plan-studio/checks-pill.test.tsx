// @vitest-environment jsdom
import type { CheckStatus } from '@tatva/design';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECKS_COPY, ChecksPill, pillText } from './ChecksPill';

/** BF-120: the checks pill's words (copy deck `checks.pill_*`), singular and plural. */

const counts = (i: number, a: number, n: number, g = 0): Record<CheckStatus, number> => ({
  important_issue: i,
  needs_attention: a,
  not_checked: n,
  looks_good: g,
});
const view = (c: Record<CheckStatus, number>, empty = false) => {
  const overall: CheckStatus = c.important_issue
    ? 'important_issue'
    : c.needs_attention
      ? 'needs_attention'
      : c.not_checked
        ? 'not_checked'
        : 'looks_good';
  return { empty, overall, counts: c };
};

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

describe('checks pill (BF-120)', () => {
  it('says every state, singular and plural, from the copy deck', () => {
    expect(pillText(view(counts(0, 0, 0, 3)))).toBe('All checks look good');
    expect(pillText(view(counts(0, 1, 0)))).toBe('1 thing needs attention');
    expect(pillText(view(counts(0, 4, 1)))).toBe('4 things need attention');
    expect(pillText(view(counts(1, 0, 0)))).toBe('1 important issue');
    expect(pillText(view(counts(3, 0, 0)))).toBe('3 important issues');
    // Important issues and attention items: the important count.
    expect(pillText(view(counts(2, 5, 1)))).toBe('2 important issues');
    expect(pillText(view(counts(0, 0, 2, 4)))).toBe('Some things are not checked yet');
    expect(pillText(view(counts(0, 0, 0), true))).toBe('No checks yet');
    expect(CHECKS_COPY['checks.pill_ok']).toBe('All checks look good');
  });

  it('shows word, icon and colour; describes itself with the screening line; says changes politely', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const open = vi.fn();
    act(() => root!.render(<ChecksPill view={view(counts(0, 2, 0))} onOpen={open} />));
    const pill = host.querySelector<HTMLButtonElement>('[data-testid="checks-pill"]')!;
    expect(pill.textContent).toBe('2 things need attention');
    expect(pill.querySelector('svg')).not.toBeNull();
    expect(pill.getAttribute('data-tone')).toBe('needs_attention');
    const desc = document.getElementById(pill.getAttribute('aria-describedby')!)!;
    expect(desc.textContent).toBe('This is a screening check, not a building approval.');
    const live = host.querySelector('[aria-live="polite"]')!;
    expect(live.textContent).toBe('');
    act(() => root!.render(<ChecksPill view={view(counts(1, 2, 0))} onOpen={open} />));
    expect(live.textContent).toBe('1 important issue');
    expect(pill.getAttribute('data-tone')).toBe('important_issue');
    act(() => pill.click());
    expect(open).toHaveBeenCalledOnce();
  });

  it('the word guard: no approval or compliance word in the new components', () => {
    const banned = [
      /approved/i,
      /approval granted/i,
      /compliant/i,
      /100%/,
      /guaranteed/i,
      /certified/i,
      /legally/i,
      /is legal/i,
    ];
    for (const file of ['ChecksPill.tsx', 'ChecksList.tsx', 'FindingCard.tsx']) {
      const src = readFileSync(join(__dirname, file), 'utf8');
      for (const w of banned) expect(src, `${file}: ${w}`).not.toMatch(w);
    }
  });
});
