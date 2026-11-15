import type { HomeRequirements } from '@tatva/contracts';
import { act } from 'react';
import { startRequirements } from '../conversation/interpret';
import { startDesigns } from '../conversation/generate-from-requirements';
import { type OptionsState, optionsFromHome, requirementsHash } from './options-state';

/** BF-050 test helpers: requirements in feet, the options the screen would keep, DOM lookups. */
export const FT = 304.8;

export function plotted(wFt: number, dFt: number, bedrooms: number): HomeRequirements {
  return {
    ...startRequirements(),
    plot: { width_mm: Math.round(wFt * FT), depth_mm: Math.round(dFt * FT) },
    bedrooms,
    sources: {
      plot: { kind: 'said', quote: `${wFt} by ${dFt} feet` },
      bedrooms: { kind: 'said', quote: `${bedrooms} bedrooms` },
    },
  };
}

/** The options state `ConversationScreen` keeps for these requirements (engine v2). */
export function stateFor(req: HomeRequirements): OptionsState {
  const made = startDesigns(req, 'v2');
  if (!made.ok) throw new Error('requirements incomplete');
  const s = optionsFromHome(made.home, requirementsHash(req));
  if (!s) throw new Error('no options state');
  return s;
}

export const flush = () => act(async () => {});
export const textOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
export function button(host: Element, name: string): HTMLButtonElement {
  const b = [...host.querySelectorAll('button')].find(
    (x) => textOf(x) === name || x.getAttribute('aria-label') === name,
  );
  if (!b) throw new Error(`No button "${name}"`);
  return b;
}
export async function click(host: Element, name: string) {
  const b = button(host, name);
  act(() => b.click());
  await flush();
}
/** Waits for the engine's tick (`window.setTimeout(..., 0)`) and the renders after it. */
export async function settle(times = 3) {
  for (let i = 0; i < times; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

/** jsdom has no `showModal`: open and close by the attribute (as `home-ask.test.tsx`). */
export function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}
