// @vitest-environment jsdom
import { DEFAULT_BRIEF, generatePlansV2 } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BriefWizard,
  ENGINE_LABEL,
  SCORE_NOTE,
  VASTU_NEEDS_FACING,
  VASTU_NOTE,
  VariantScore,
} from './BriefWizard';

/** DS-019: the wizard's generator v2 cards (score, reasons, Vastu line, engine label). */

const brief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  plot_width_mm: 11_000,
  plot_depth_mm: 14_000,
  extras: ['pooja' as const],
};

function firstVariant(b: typeof brief) {
  const res = generatePlansV2({ brief: b, site: null });
  if (!res.ok) throw new Error(res.reason);
  return res.variants[0]!;
}

describe('generator v2 layout card', () => {
  it('shows the score as text, how it is scored, and up to three reasons', () => {
    const v = firstVariant(brief);
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked={false} />);
    expect(html).toContain(`Score ${v.score} out of 100`);
    expect(html).toContain('How this is scored');
    expect(html).toContain('Tatva assumptions');
    expect(SCORE_NOTE).toMatch(/weights are Tatva assumptions/i);
    const reasons = html.match(/(Good|To weigh): /g) ?? [];
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.length).toBeLessThanOrEqual(3);
    expect(html).not.toContain('Vastu');
    expect(html).not.toMatch(/AI generated/i);
  });

  it('with Vastu on and facing known, a separate line with the list and the preference note', () => {
    const v = firstVariant({ ...brief, vastu: true, facing: 'east' });
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked />);
    expect(html).toContain(`Vastu preferences: ${v.vastu!.met} of ${v.vastu!.of} met.`);
    expect(html).toContain(VASTU_NOTE);
    expect(html).toContain('Kitchen in the south-east part of the home');
  });

  it('with Vastu on and facing unknown, it asks for the facing', () => {
    const v = firstVariant({ ...brief, vastu: true, facing: null });
    const html = renderToStaticMarkup(<VariantScore variant={v} vastuAsked />);
    expect(html).toContain(VASTU_NEEDS_FACING);
  });

  it('labels the engine as rule based, never AI generated', () => {
    expect(ENGINE_LABEL).toBe('Tatva layout engine (rule based, no AI)');
  });
});

describe('brief wizard engine choice', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
  });
  const click = (text: string) => {
    const b = [...host!.querySelectorAll('button')].find((x) => x.textContent === text);
    if (!b) throw new Error(`No button ${text}`);
    act(() => b.click());
  };

  it('offers "Try the new layout engine" and shows scored cards with real stages', () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} />));
    for (let i = 0; i < 5; i++) click('Next'); // DS-044: Describe comes first
    const box = [...host.querySelectorAll('label')].find((l) =>
      l.textContent?.includes('Try the new layout engine'),
    )!;
    const input = box.querySelector('input')!;
    expect(input.checked).toBe(false);
    act(() => input.click());
    click('Generate layouts');
    expect(host.textContent).toContain('Scoring the layout (layout A)');
    expect(host.textContent).toContain(ENGINE_LABEL);
    expect(host.textContent).toMatch(/Score \d+ out of 100/);
    expect(host.textContent).not.toMatch(/\d+%/);
  });

  it('uses v2 by default when the switch is on', () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() =>
      root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} defaultEngine="v2" />),
    );
    for (let i = 0; i < 5; i++) click('Next'); // DS-044: Describe comes first
    const box = [...host.querySelectorAll('label')].find((l) =>
      l.textContent?.includes('Use the new layout engine'),
    )!;
    expect(box.querySelector('input')!.checked).toBe(true);
  });
});
