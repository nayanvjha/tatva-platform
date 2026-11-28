import type { PlanFurniture } from '@tatva/contracts';
import { GENERIC_BADGE } from './generic';

/**
 * BF-092 (D-BF-0922, REVIEW): every furniture item on screen and in the plan file is exactly one
 * of three built kinds, each with one badge. The fourth kind, "Tatva AI concept, not a real product",
 * is not built: it needs SD-25, OD-02, OD-03 and OD-08.
 *
 * - "Generic, not a real product": a BF-090 generic piece, and any demo template (a demo size is
 *   not a product).
 * - "Verified product": a catalogue product whose size the maker confirmed (`catalogue_listed`).
 * - "Your own item": a size the person typed (`user`; also a size checked on site, and a
 *   catalogue size the server could not confirm, which it stores as `user`).
 */
export type FurnitureKind = 'generic' | 'verified' | 'own';

export const FURNITURE_BADGES: Readonly<Record<FurnitureKind, string>> = Object.freeze({
  generic: GENERIC_BADGE,
  verified: 'Verified product',
  own: 'Your own item',
});

export function furnitureKind(f: Pick<PlanFurniture, 'item' | 'size'>): FurnitureKind {
  if (f.item.kind === 'own' || f.size.source === 'user' || f.size.source === 'site_verified')
    return 'own';
  if (f.item.kind === 'catalogue' && f.size.source === 'catalogue_listed') return 'verified';
  return 'generic';
}

/** The one badge a piece shows. */
export function furnitureBadge(f: Pick<PlanFurniture, 'item' | 'size'>): string {
  return FURNITURE_BADGES[furnitureKind(f)];
}
