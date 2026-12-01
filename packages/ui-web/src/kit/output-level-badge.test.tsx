import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OutputLevelBadge } from './OutputLevelBadge';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Scenario 2 W1.01: the badge says the level in words and explains it on open. */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('OutputLevelBadge', () => {
  it('shows "Level 1: Visual idea only" as real text with that accessible name', () => {
    act(() => root.render(<OutputLevelBadge level={1} reason="Made with Tatva AI" />));
    const summary = host.querySelector('summary')!;
    expect(summary.textContent).toBe('Level 1: Visual idea only');
    expect(summary.getAttribute('aria-label')).toBe('Level 1: Visual idea only');
    expect(host.textContent).toContain('Sizes and safety are not checked.');
    expect(host.textContent).toContain('Made with Tatva AI');
    expect(host.querySelector('[data-output-level="1"]')).not.toBeNull();
  });

  it('opens its explanation from the keyboard (a native disclosure)', () => {
    act(() => root.render(<OutputLevelBadge level={3} />));
    const details = host.querySelector('details')!;
    expect(details.open).toBe(false);
    act(() => host.querySelector('summary')!.click());
    expect(details.open).toBe(true);
    expect(host.textContent).toContain('Not a professional review.');
  });

  it('renders nothing while the level is unknown, never a guess', () => {
    act(() => root.render(<OutputLevelBadge level={null} />));
    expect(host.innerHTML).toBe('');
  });
});
