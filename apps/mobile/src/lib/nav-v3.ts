import type { UserRole } from '@tatva/contracts';
import type { IconName } from '@tatva/icons/native';
import type { Href } from 'expo-router';
import { currentFeatures, featureOn, useFeatureSnapshot, type Features } from './features';
import { startChoices, type StartChoiceId } from './start-choices';

/**
 * SMC-16 (TATVA-DOCS/50 doc 19 section 3a): navigation V3 on the phone, behind `smc_nav_v3`. With
 * the switch off every helper here answers what the app did before it, so the old bars, links and
 * fallbacks are unchanged.
 */
export const navV3On = (f: Features = currentFeatures()): boolean => featureOn(f, 'smc_nav_v3');

/** The switch as last read: the tabs layout has already asked for it. */
export function useNavV3(): boolean {
  return navV3On(useFeatureSnapshot());
}

export type DiscoverParams = { category?: string; area?: 'all' };

const PROS = '/community?segment=professionals';

/** Professional discovery (081): the Discover tab today, Community's Professionals with V3. */
export function discoverHref(): Href {
  return navV3On() ? PROS : '/';
}

/** The same with a trade or an area (H-10's doors). */
export function discoverTarget(params: DiscoverParams = {}) {
  return navV3On()
    ? { pathname: '/community' as const, params: { segment: 'professionals', ...params } }
    : { pathname: '/' as const, params };
}

/** My boards: a segment of Ideas today; with V3 in Projects, or a professional's Portfolio. */
export function boardsHref(role: UserRole | null): Href {
  if (!navV3On()) return '/canvas';
  return role === 'professional' ? '/portfolio?segment=boards' : '/projects?segment=boards';
}

export interface CreateChoice {
  id: 'board' | 'moodboard' | 'portfolio' | StartChoiceId;
  icon: IconName;
  title: string;
  body: string;
  route: Href;
}

const START_ICON: Partial<Record<StartChoiceId, IconName>> = {
  redesign: 'ai',
  plan: 'plan-view',
  professional: 'people',
};

/**
 * The Create sheet (3a.5), in its order. Every item opens a flow that works on this phone today:
 * one whose switch is off, or that is not built yet (templates, design questions, posts, search
 * with a photo), is absent, never greyed.
 */
export function createChoices(f: Features, boards: boolean, role: UserRole): CreateChoice[] {
  const pro = role === 'professional';
  const out: CreateChoice[] = [];
  if (boards)
    out.push({
      id: 'board',
      icon: 'dashboard',
      title: 'New board',
      body: 'Collect photos, products and colours.',
      route: '/boards/new',
    });
  // MB-01: one Moodboard entry; the start sheet opens over the Moodboards list.
  if (featureOn(f, 'mvx_moodboard_entry') && featureOn(f, 'canvas_phone'))
    out.push({
      id: 'moodboard',
      icon: 'layers',
      title: 'Create a moodboard',
      body: 'Compose photos, colours and notes for a room.',
      route: '/moodboards?start=1',
    });
  if (pro)
    out.push({
      id: 'portfolio',
      icon: 'gallery',
      title: 'Add a project',
      body: 'Show homeowners your finished work.',
      route: '/portfolio?add=1',
    });
  const wanted: StartChoiceId[] = pro ? ['plan'] : ['redesign', 'plan', 'professional'];
  for (const c of startChoices(f)) {
    const icon = START_ICON[c.id];
    if (icon && wanted.includes(c.id))
      out.push({ id: c.id, icon, title: c.title, body: c.body, route: c.route });
  }
  return out;
}
