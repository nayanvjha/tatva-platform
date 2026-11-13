import type { FeatureFlagId } from '@tatva/contracts';
import { featureOn, type Features } from './features';

/**
 * Spec 3.1 (EC-003): "What would you like to design today?" choices. A choice whose feature is OFF
 * is absent, not greyed; a choice that is ON but not set up shows, and its first screen explains.
 * A choice with no working phone flow yet has no entry point (spec 7.7): "Plan a new house" waits
 * for the phone plan list (Prompts 014 and 019), "Find products" for the catalogue (004 to 006).
 */
export type StartChoiceId = 'redesign' | 'plan' | 'room' | 'ideas' | 'products' | 'professional';

export interface StartChoice {
  id: StartChoiceId;
  title: string;
  body: string;
  route: string;
}

const CHOICES: readonly (StartChoice & {
  /** Shown when any of these is on; `[]` means always. */
  needs: readonly FeatureFlagId[];
  /** False while the phone has no working flow for it. */
  onPhone: boolean;
})[] = [
  {
    id: 'redesign',
    title: 'Redesign a room I have',
    body: 'Start from a photo of your room.',
    route: '/ai',
    needs: ['room_upload'],
    onPhone: true,
  },
  {
    id: 'plan',
    title: 'Plan a new house',
    body: 'Rooms, floors and a layout for your plot.',
    route: '/',
    needs: ['plan_generation'],
    onPhone: false,
  },
  {
    id: 'room',
    title: 'Design a room from scratch',
    body: 'Lay out furniture in a blank room.',
    route: '/design/new',
    needs: ['design_canvas'],
    onPhone: true,
  },
  {
    id: 'ideas',
    title: 'Find ideas',
    body: 'Photos of real Indian homes, saved to boards.',
    route: '/canvas',
    needs: ['inspiration_feed', 'collections'],
    onPhone: true,
  },
  {
    id: 'products',
    title: 'Find products',
    body: 'Furniture and finishes from suppliers.',
    route: '/',
    needs: ['catalogue', 'product_search'],
    onPhone: false,
  },
  {
    id: 'professional',
    title: 'Find a professional',
    body: 'Verified designers and contractors near you.',
    route: '/',
    needs: [],
    onPhone: true,
  },
];

export function startChoices(features: Features): StartChoice[] {
  return CHOICES.filter(
    (c) => c.onPhone && (c.needs.length === 0 || c.needs.some((id) => featureOn(features, id))),
  ).map(({ id, title, body, route }) => ({ id, title, body, route }));
}
