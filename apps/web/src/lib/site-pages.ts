import { AI_COPY as C, type AiCapabilityRow } from '@/content/site/ai';
import type { JourneyStepKey } from '@/content/site/product';
import type { SiteFeatures } from './site-features';

/** G-04: page logic for the editorial pages, kept out of the page files so it can be tested. */

export type StepState =
  | { state: 'live'; href: string | null }
  /** Built and working in the phone app, with no web page yet. */
  | { state: 'app' }
  | { state: 'not_set_up' };

/** Whether each journey step works on this version, from the live flags; never assumed. */
export function journeyStates(
  f: SiteFeatures,
  s: { edits: string | null; variations: string | null; sharing: string | null },
): Record<JourneyStepKey, StepState> {
  const on = (x: string | null) => x === 'on';
  return {
    discover: f.ideas
      ? { state: 'live', href: '/ideas' }
      : f.products
        ? { state: 'live', href: '/products' }
        : { state: 'not_set_up' },
    // Boards are built in the phone app; the web has no boards page yet.
    save: { state: 'app' },
    studio: f.redesign ? { state: 'live', href: '/studio' } : { state: 'not_set_up' },
    edit: f.redesign && on(s.edits) ? { state: 'live', href: '/studio' } : { state: 'not_set_up' },
    canvas: f.canvas ? { state: 'live', href: '/canvas' } : { state: 'not_set_up' },
    variations:
      f.redesign && on(s.variations) ? { state: 'live', href: '/studio' } : { state: 'not_set_up' },
    animate: { state: 'not_set_up' },
    export: on(s.sharing) ? { state: 'live', href: null } : { state: 'not_set_up' },
  };
}

/** The rows to show with their live status: on is Live, not set up says so, off is absent. */
export function capabilityRows(
  flags: Record<string, { state: string } | undefined> | null,
): (AiCapabilityRow & { status: 'live' | 'not_set_up' })[] {
  if (!flags) return [];
  const out: (AiCapabilityRow & { status: 'live' | 'not_set_up' })[] = [];
  for (const r of C.rows as readonly AiCapabilityRow[]) {
    const st = flags[r.flag]?.state;
    if (st === 'on') out.push({ ...r, status: 'live' });
    else if (st === 'not_set_up') out.push({ ...r, status: 'not_set_up' });
  }
  return out;
}
