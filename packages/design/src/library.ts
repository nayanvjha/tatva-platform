import type { LibraryItem, LibraryMaterial } from '@tatva/contracts';

/**
 * Seeded demo library for the bedroom slice. Every size here is a DEMO TEMPLATE chosen so the
 * layout engine has something to place; none is a manufacturer's figure, and the app labels them
 * "Demo size, edit to match your product" (decision D-AID-07). Real items arrive from verified
 * catalogue partners (24/08 D-7) with `manufacturer_confirmed`. Style slugs match the `styles`
 * table (seed 010); material tag slugs match `tags` kind material (seed 007).
 */

const DEMO = 'Tatva demo template, not a product. Edit the size to match what you buy.';

const t = (
  id: string,
  category: LibraryItem['category'],
  label: string,
  styles: string[],
  [width_mm, depth_mm, height_mm]: [number, number, number],
  front_access: LibraryItem['front_access'],
  default_material_id: string,
  material_ids: string[],
): LibraryItem => ({
  id,
  category,
  label,
  styles,
  width_mm,
  depth_mm,
  height_mm,
  front_access,
  default_material_id,
  material_ids,
  verification: 'demo_template',
  source_note: DEMO,
});

const WOODS = ['oak-natural', 'teak-honey', 'walnut-dark', 'white-laminate', 'ash-veneer'];
const FABRICS = ['linen-oat', 'boucle-ivory', 'wool-charcoal', 'cotton-olive'];

export const DEMO_LIBRARY: readonly LibraryItem[] = [
  t(
    'bed-queen-panel',
    'bed',
    'Queen bed, low panel headboard',
    ['japandi', 'minimal', 'warm-modern'],
    [1_620, 2_100, 900],
    'none',
    'oak-natural',
    WOODS,
  ),
  t(
    'bed-king-upholstered',
    'bed',
    'King bed, rounded upholstered headboard',
    ['warm-modern', 'contemporary'],
    [1_920, 2_150, 1_100],
    'none',
    'boucle-ivory',
    FABRICS,
  ),
  t(
    'bed-queen-carved',
    'bed',
    'Queen bed, carved headboard',
    ['modern-indian'],
    [1_650, 2_120, 1_200],
    'none',
    'teak-honey',
    WOODS,
  ),
  t(
    'bed-single-platform',
    'bed',
    'Single platform bed',
    ['minimal', 'japandi'],
    [1_000, 2_000, 400],
    'none',
    'ash-veneer',
    WOODS,
  ),
  t(
    'wardrobe-hinged-3',
    'wardrobe',
    'Three-door hinged wardrobe',
    ['contemporary', 'warm-modern', 'modern-indian'],
    [1_500, 600, 2_100],
    'hinged_doors',
    'white-laminate',
    WOODS,
  ),
  t(
    'wardrobe-sliding-2',
    'wardrobe',
    'Two-door sliding wardrobe',
    ['minimal', 'contemporary', 'japandi'],
    [1_800, 650, 2_400],
    'sliding_doors',
    'oak-natural',
    WOODS,
  ),
  t(
    'side-table-round',
    'side_table',
    'Round side table',
    ['warm-modern', 'japandi', 'contemporary'],
    [450, 450, 550],
    'none',
    'oak-natural',
    WOODS,
  ),
  t(
    'side-table-cane',
    'side_table',
    'Cane-front side table',
    ['modern-indian', 'warm-modern'],
    [500, 400, 550],
    'drawers',
    'teak-honey',
    WOODS,
  ),
  t(
    'desk-slim',
    'desk',
    'Slim writing desk',
    ['minimal', 'japandi', 'contemporary'],
    [1_100, 550, 750],
    'none',
    'ash-veneer',
    WOODS,
  ),
  t(
    'chair-desk',
    'chair',
    'Desk chair',
    ['minimal', 'contemporary', 'warm-modern', 'japandi'],
    [480, 520, 800],
    'none',
    'oak-natural',
    WOODS,
  ),
  t(
    'dresser-4-drawer',
    'dresser',
    'Four-drawer dresser',
    ['warm-modern', 'modern-indian', 'contemporary'],
    [1_000, 450, 800],
    'drawers',
    'walnut-dark',
    WOODS,
  ),
  t(
    'bench-3ft-rounded',
    'bench',
    'Rounded wooden bench, 3 ft',
    ['japandi', 'warm-modern', 'minimal'],
    [914, 400, 450],
    'none',
    'oak-natural',
    WOODS,
  ),
  t(
    'bench-4ft-rounded',
    'bench',
    'Rounded wooden bench, 4 ft',
    ['japandi', 'warm-modern', 'minimal'],
    [1_219, 400, 450],
    'none',
    'oak-natural',
    WOODS,
  ),
  t(
    'rug-wool',
    'rug',
    'Flat-weave rug',
    ['japandi', 'minimal', 'warm-modern', 'contemporary', 'modern-indian'],
    [1_700, 2_400, 10],
    'none',
    'wool-charcoal',
    FABRICS,
  ),
  t(
    'sofa-3-seat',
    'sofa',
    'Three-seat sofa',
    ['warm-modern', 'contemporary'],
    [2_100, 900, 800],
    'seat',
    'linen-oat',
    FABRICS,
  ),
  // TB-7 (D-TB-50): a TV unit for living rooms (TC-03, TC-04 place one on a wall).
  t(
    'tv-unit-1800',
    'tv_unit',
    'Low TV unit, 1.8 m',
    ['warm-modern', 'contemporary', 'minimal'],
    [1_800, 400, 500],
    'drawers',
    'oak-natural',
    WOODS,
  ),
  t(
    'coffee-table-round',
    'coffee_table',
    'Round coffee table',
    ['warm-modern', 'japandi', 'contemporary'],
    [900, 900, 400],
    'none',
    'oak-natural',
    WOODS,
  ),
];

const m = (
  id: string,
  label: string,
  family: LibraryMaterial['family'],
  tone: LibraryMaterial['tone'],
  swatch_hex: string,
  tag_slug: string | null,
): LibraryMaterial => ({
  id,
  label,
  family,
  tone,
  swatch_hex,
  tag_slug,
  verification: 'demo_template',
});

export const DEMO_MATERIALS: readonly LibraryMaterial[] = [
  m('oak-natural', 'Natural oak', 'wood', 'light', '#C9A777', 'oak'),
  m('ash-veneer', 'Ash veneer', 'veneer', 'light', '#D8C3A0', 'veneer'),
  m('teak-honey', 'Honey teak', 'wood', 'medium', '#A8743F', 'teak'),
  m('walnut-dark', 'Dark walnut', 'wood', 'dark', '#5B3A24', 'walnut'),
  m('white-laminate', 'Matt white laminate', 'laminate', 'light', '#EEEAE2', 'laminate'),
  m('linen-oat', 'Oat linen', 'fabric', 'light', '#D9CDB8', null),
  m('boucle-ivory', 'Ivory boucle', 'fabric', 'light', '#EFE8DA', null),
  m('wool-charcoal', 'Charcoal wool', 'fabric', 'dark', '#3E3D3A', null),
  m('cotton-olive', 'Olive cotton', 'fabric', 'medium', '#7A7A52', null),
  m('paint-ivory', 'Warm ivory paint', 'paint', 'light', '#F2ECDF', null),
  m('paint-olive', 'Restrained olive paint', 'paint', 'medium', '#8C8A6A', null),
  m('gypsum-white', 'White gypsum', 'gypsum', 'light', '#F6F4EF', null),
  m('marble-white', 'White marble', 'stone', 'light', '#E7E3DC', 'marble'),
  m('tile-terracotta', 'Terracotta tile', 'tile', 'medium', '#B5643F', 'terracotta'),
  m('brass-brushed', 'Brushed brass', 'metal', 'medium', '#B8955A', 'brass'),
];

export function libraryItem(id: string): LibraryItem | undefined {
  return DEMO_LIBRARY.find((i) => i.id === id);
}

export function libraryMaterial(id: string | null | undefined): LibraryMaterial | undefined {
  return id ? DEMO_MATERIALS.find((i) => i.id === id) : undefined;
}
