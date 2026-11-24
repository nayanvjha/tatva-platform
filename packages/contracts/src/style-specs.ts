import { z } from './zod';
import { WorkspaceRoomType } from './room-types';

/**
 * ARD 07 (D-ARD-18): the AI Redesign style library. Each style is a full specification, not a
 * label: palette, materials, furniture language, lighting, textures, what to avoid and how it reads
 * in an Indian home. Written by Tatva in its own words. This file is the single source for the
 * compiler, the screens and the tests; seed 064 stores the same JSON in `styles.spec` (a test keeps
 * them equal). No text names a brand, a measurement or a money figure.
 *
 * Workspace styles are selected by `styles.spec IS NOT NULL AND status <> 'inactive'`; the twelve new
 * rows are `draft`, so Ideas, taxonomy and interests (which read `status = 'active'`) do not change.
 */

export const STYLE_SLUGS = [
  'contemporary-indian',
  'modern-indian',
  'contemporary-luxury',
  'japandi',
  'scandinavian',
  'minimal',
  'mid-century-modern',
  'industrial',
  'mediterranean',
  'traditional-indian',
  'transitional',
  'art-deco',
  'rustic',
  'contemporary-classic',
  'biophilic',
] as const;
export const StyleSlug = z.enum(STYLE_SLUGS);
export type StyleSlug = z.infer<typeof StyleSlug>;

/** Auto: not a row. The design brief picks styles for the room (`resolveAutoStyles`). */
export const AUTO_STYLE = 'auto';

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
const TagSlug = z
  .string()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const Phrase = z.string().trim().min(1).max(60);
const StyleRoomType = WorkspaceRoomType.exclude(['auto']);

export const StyleSpec = z
  .object({
    slug: StyleSlug,
    display_name: z.string().min(2).max(40),
    summary: z.string().max(200),
    palette: z.array(Hex).min(5).max(7),
    swatch: z.array(Hex).min(3).max(5),
    materials: z.array(TagSlug).min(4).max(8),
    furniture_language: z.array(Phrase).min(3).max(6),
    lighting_approach: z.array(Phrase).min(2).max(4),
    textures: z.array(TagSlug).min(2).max(6),
    avoid: z.array(Phrase).min(3).max(8),
    indian_context: z.array(z.string().trim().min(1).max(120)).min(1).max(4),
    best_room_types: z.array(StyleRoomType).min(1).max(8),
  })
  .strict()
  .refine((s) => s.swatch.every((h) => s.palette.includes(h)), { message: 'swatch_subset' });
export type StyleSpec = z.infer<typeof StyleSpec>;

export const STYLE_SPECS: readonly StyleSpec[] = [
  {
    slug: 'contemporary-indian',
    display_name: 'Contemporary Indian',
    summary:
      "Today's Indian home: clean lines and warm neutrals, with one crafted piece that gives the room its character.",
    palette: ['#f3eee5', '#dccbb4', '#a9825f', '#4e3b2c', '#c5903f', '#3b5e58'],
    swatch: ['#f3eee5', '#a9825f', '#c5903f', '#3b5e58'],
    materials: ['teak', 'linen', 'terrazzo', 'brass', 'jute'],
    furniture_language: [
      'low, clean-lined sofa with loose cushions',
      'solid wood centre table with rounded edges',
      'one crafted accent piece such as a carved console',
      'slim open shelves for a few chosen objects',
    ],
    lighting_approach: ['warm ambient light from hidden coves', 'one brass lamp as the accent'],
    textures: ['matte-plaster', 'handloom-weave'],
    avoid: ['heavy ornament on every surface', 'high-gloss laminates', 'more than one bold accent'],
    indian_context: [
      'Works with vitrified tile or kota floors already in many apartments',
      'Leaves room for a small diya shelf or family photographs',
    ],
    best_room_types: ['living', 'dining', 'bedroom_master', 'foyer'],
  },
  {
    slug: 'modern-indian',
    display_name: 'Modern Indian',
    summary:
      'Modern layouts with Indian craft: cane, brass, carved sheesham and handloom in bright, festive colour.',
    palette: ['#f6efe0', '#c2410c', '#0f6b6b', '#e0a526', '#a0306a'],
    swatch: ['#f6efe0', '#c2410c', '#0f6b6b', '#e0a526'],
    materials: ['cane', 'sheesham', 'brass', 'handloom-cotton', 'kota-stone'],
    furniture_language: [
      'cane-backed chairs and benches',
      'sheesham pieces with simple carved detail',
      'floor seating with bolsters for gatherings',
      'a low swing or jhoola where space allows',
    ],
    lighting_approach: ['pierced brass pendants casting patterns', 'warm lamps at sitting height'],
    textures: ['woven-cane', 'carved-wood', 'block-print'],
    avoid: [
      'all-white rooms with no craft',
      'cold chrome finishes',
      'mass-produced imitation carving',
    ],
    indian_context: [
      'Draws on cane, brass and handloom made across India',
      'Suits festivals and family gatherings with flexible seating',
    ],
    best_room_types: ['living', 'pooja', 'foyer', 'dining'],
  },
  {
    slug: 'contemporary-luxury',
    display_name: 'Contemporary Luxury',
    summary:
      'Rich but restrained: veined stone, velvet, slim metal trims and layered light in deep, quiet tones.',
    palette: ['#ebe6e1', '#8c7b6b', '#2b2a2f', '#6b2737', '#b89b5e', '#1d3b4a'],
    swatch: ['#ebe6e1', '#2b2a2f', '#6b2737', '#b89b5e'],
    materials: ['marble', 'velvet', 'smoked-glass', 'polished-brass', 'walnut-veneer'],
    furniture_language: [
      'deep upholstered sofa in velvet',
      'stone-topped tables on slim metal bases',
      'a statement headboard with soft panels',
      'tailored cabinets with hidden handles',
    ],
    lighting_approach: [
      'layered light: cove, wall washers and a sculptural pendant',
      'dimmable warm light for the evening',
    ],
    textures: ['veined-stone', 'plush-pile', 'mirror-finish'],
    avoid: ['clutter on display surfaces', 'loud logos or patterns', 'cheap shiny imitation stone'],
    indian_context: [
      'Suits Indian marble and stone floors that many homes already have',
      'Gives a formal room for hosting guests',
    ],
    best_room_types: ['living', 'bedroom_master', 'dining', 'foyer'],
  },
  {
    slug: 'japandi',
    display_name: 'Japandi',
    summary: 'Calm and low: light wood, paper and linen, very few pieces and soft muted colour.',
    palette: ['#e9dfcf', '#b9a184', '#9a6b4b', '#55604a', '#2c2a25'],
    swatch: ['#e9dfcf', '#b9a184', '#55604a', '#2c2a25'],
    materials: ['light-oak', 'ash', 'rice-paper', 'stoneware', 'raw-linen'],
    furniture_language: [
      'low platform bed or low sofa',
      'simple wooden frames with visible joinery',
      'paper or slatted screens to divide space',
    ],
    lighting_approach: ['paper lanterns with a soft glow', 'daylight filtered through sheer linen'],
    textures: ['paper-screen', 'matte-clay', 'slub-weave'],
    avoid: ['bright saturated colours', 'heavy ornament', 'many small decor pieces'],
    indian_context: [
      'Keeps rooms cool and quiet in hot months',
      'Low seating sits well with the habit of sitting close to the floor',
    ],
    best_room_types: ['bedroom_master', 'study_home_office', 'bedroom_guest', 'living'],
  },
  {
    slug: 'scandinavian',
    display_name: 'Scandinavian',
    summary:
      'Bright and practical: pale wood, soft textiles and simple pieces that are easy to live with.',
    palette: ['#ffffff', '#dfe8ee', '#d6b98f', '#6f8fa6', '#e8b9a6', '#2f3e46'],
    swatch: ['#ffffff', '#d6b98f', '#6f8fa6', '#e8b9a6'],
    materials: ['birch', 'white-oak', 'wool', 'cotton', 'ceramic'],
    furniture_language: [
      'light wooden frames with tapered legs',
      'soft fabric sofa in a pale shade',
      'practical storage with simple fronts',
      'a small reading chair by the window',
    ],
    lighting_approach: ['as much daylight as possible', 'white or pale shades on simple lamps'],
    textures: ['chunky-knit', 'smooth-paint'],
    avoid: ['dark heavy wood', 'thick curtains that block light', 'ornate carving'],
    indian_context: [
      'Bright, light colours help smaller city flats feel larger',
      'Cotton and wool layers can change with the season',
    ],
    best_room_types: [
      'bedroom_kids',
      'living',
      'multi_purpose',
      'study_home_office',
      'kitchen_modular',
    ],
  },
  {
    slug: 'minimal',
    display_name: 'Minimalist',
    summary:
      'Only what is needed: hidden storage, plain surfaces and a quiet palette of whites and greys.',
    palette: ['#fbfbfa', '#e1e3e5', '#b3b7bb', '#6c7075', '#26292c'],
    swatch: ['#fbfbfa', '#b3b7bb', '#6c7075', '#26292c'],
    materials: ['microcement', 'matte-lacquer', 'frosted-glass', 'maple'],
    furniture_language: [
      'flush built-in storage with no visible handles',
      'a few pieces with plain geometric forms',
      'one large surface instead of many small ones',
    ],
    lighting_approach: ['hidden linear light', 'even daylight with no heavy curtains'],
    textures: ['seamless-plaster', 'flat-matte'],
    avoid: ['open shelves full of objects', 'busy patterns', 'more than three colours'],
    indian_context: [
      'Closed storage hides everyday items in busy family homes',
      'Easy to clean in dusty seasons',
    ],
    best_room_types: ['bedroom_guest', 'study_home_office', 'kitchen_modular', 'bathroom'],
  },
  {
    slug: 'mid-century-modern',
    display_name: 'Mid-century Modern',
    summary:
      'Tapered legs, warm walnut, curved forms and graphic accents in mustard, burnt orange and green.',
    palette: ['#efe6d2', '#b8862b', '#7f8a3a', '#2d6f8e', '#5b3a22'],
    swatch: ['#b8862b', '#7f8a3a', '#2d6f8e', '#5b3a22'],
    materials: ['walnut', 'molded-plywood', 'leather', 'boucle'],
    furniture_language: [
      'sofas and chairs on slim tapered legs',
      'curved lounge chair with a low back',
      'long low sideboard',
      'round dining table with a pedestal base',
    ],
    lighting_approach: ['globe and arc floor lamps', 'warm light at low level'],
    textures: ['tweed', 'smooth-veneer', 'graphic-print'],
    avoid: ['heavy curtains with swags', 'glass-and-chrome furniture', 'grey-only colour'],
    indian_context: [
      'Echoes the furniture of many Indian homes from the sixties and seventies',
      'Compact pieces fit apartment living rooms',
    ],
    best_room_types: ['living', 'study_home_office', 'dining'],
  },
  {
    slug: 'industrial',
    display_name: 'Industrial',
    summary:
      'Exposed textures and honest materials: concrete look, black metal, old wood and darker accents.',
    palette: ['#b9b3a9', '#3e4246', '#1c1c1c', '#8c4f2f', '#c08a54'],
    swatch: ['#b9b3a9', '#3e4246', '#1c1c1c', '#8c4f2f'],
    materials: ['concrete', 'black-steel', 'reclaimed-wood', 'exposed-brick'],
    furniture_language: [
      'metal-framed shelves and tables',
      'worn leather or canvas seating',
      'factory-style stools and benches',
    ],
    lighting_approach: ['exposed bulbs and metal pendants', 'track lights on dark rails'],
    textures: ['raw-concrete', 'rusted-metal', 'distressed-wood'],
    avoid: ['pastel colours', 'delicate ornament', 'glossy finishes everywhere'],
    indian_context: [
      'Suits converted spaces, studios and home offices',
      'Hard-wearing surfaces stand up to heavy daily use',
    ],
    best_room_types: ['study_home_office', 'living', 'multi_purpose'],
  },
  {
    slug: 'mediterranean',
    display_name: 'Mediterranean',
    summary:
      'Sunlit and relaxed: lime-washed walls, terracotta, arches, painted tile and blue and white accents.',
    palette: ['#f7f1e3', '#e3c9a4', '#c66b3d', '#2f5fa8', '#6b7f3a'],
    swatch: ['#f7f1e3', '#c66b3d', '#2f5fa8', '#6b7f3a'],
    materials: ['lime-plaster', 'terracotta', 'wrought-iron', 'glazed-tile'],
    furniture_language: [
      'rounded arches and built-in seating',
      'simple wooden tables with turned legs',
      'wrought iron chairs and plant stands',
    ],
    lighting_approach: ['bright daylight with sheer curtains', 'lanterns for the evening'],
    textures: ['lime-wash', 'hand-painted-tile', 'rough-plaster'],
    avoid: ['dark heavy wood throughout', 'cold grey palettes', 'shiny synthetic surfaces'],
    indian_context: [
      'Terracotta and lime plaster are made locally and stay cool',
      'Balconies and verandahs suit the outdoor feel',
    ],
    best_room_types: ['balcony', 'dining', 'living', 'bathroom'],
  },
  {
    slug: 'traditional-indian',
    display_name: 'Traditional Indian',
    summary:
      'Carved wood, jaali screens, brass and rich textiles in deep, warm colour, as in an old family home.',
    palette: ['#f2e2c4', '#8e1b1b', '#c7922f', '#3f2a1d', '#1e4d3b', '#d46a1f'],
    swatch: ['#8e1b1b', '#c7922f', '#1e4d3b', '#d46a1f'],
    materials: ['rosewood', 'carved-teak', 'silk', 'marble-inlay', 'bell-metal'],
    furniture_language: [
      'carved wooden sofa or diwan with bolsters',
      'jaali screens and carved doors',
      'a brass-trimmed chest or trunk',
      'a dignified mandir unit in wood or marble',
    ],
    lighting_approach: ['brass diyas and lamps', 'warm light through jaali patterns'],
    textures: ['jaali', 'brocade', 'hand-carving'],
    avoid: ['plain white walls with no colour', 'cold steel and glass', 'flat-pack furniture'],
    indian_context: [
      'Celebrates craft from many regions of India',
      'Natural setting for the pooja corner and festivals',
    ],
    best_room_types: ['pooja', 'living', 'dining', 'bedroom_master'],
  },
  {
    slug: 'transitional',
    display_name: 'Transitional',
    summary:
      'Classic shapes made simple: soft neutrals, comfortable upholstery and a little polished metal.',
    palette: ['#efe7da', '#c8b8a2', '#8f9ea8', '#5c4f45', '#b5a27a'],
    swatch: ['#efe7da', '#c8b8a2', '#8f9ea8', '#5c4f45'],
    materials: ['painted-wood', 'nickel', 'limestone', 'chenille'],
    furniture_language: [
      'rolled-arm sofa with a simple outline',
      'classic dining chairs with upholstered seats',
      'framed mirrors and plain cabinetry',
    ],
    lighting_approach: ['drum-shade lamps and a simple chandelier', 'soft even light'],
    textures: ['linen-weave', 'soft-sheen'],
    avoid: ['very bold colour', 'heavy carving', 'very stark minimalism'],
    indian_context: [
      'A safe middle ground when family members like different styles',
      'Neutral base that takes festive decor easily',
    ],
    best_room_types: ['living', 'bedroom_master', 'bedroom_guest', 'dining'],
  },
  {
    slug: 'art-deco',
    display_name: 'Art Deco',
    summary: 'Bold geometry, brass inlay, jewel tones and curved forms, glamorous and graphic.',
    palette: ['#0f3d3a', '#1b1f3b', '#c9a24a', '#f1e7d3', '#7a1f3d', '#111111'],
    swatch: ['#0f3d3a', '#c9a24a', '#7a1f3d', '#111111'],
    materials: ['brass', 'black-lacquer', 'burl-wood', 'onyx'],
    furniture_language: [
      'curved sofas and rounded armchairs',
      'stepped and fan-shaped forms',
      'mirrored or lacquered cabinets with metal inlay',
    ],
    lighting_approach: ['sculptural glass and brass fittings', 'up-lights that show off geometry'],
    textures: ['fluted-panel', 'sunburst-inlay', 'velvet-pile'],
    avoid: ['rustic raw wood', 'washed-out pastels', 'plain boxy furniture'],
    indian_context: [
      'Recalls the deco buildings of Mumbai',
      'Makes a striking dining room or entrance',
    ],
    best_room_types: ['dining', 'foyer', 'living'],
  },
  {
    slug: 'rustic',
    display_name: 'Rustic',
    summary: 'Raw timber, stone and handmade textures in earthy colour, simple and relaxed.',
    palette: ['#e5d3b3', '#8b6a3e', '#5a3e26', '#6e7a3c', '#a4432a'],
    swatch: ['#e5d3b3', '#8b6a3e', '#6e7a3c', '#a4432a'],
    materials: ['rough-sawn-timber', 'fieldstone', 'clay-brick', 'wool-felt'],
    furniture_language: [
      'chunky wooden tables and benches',
      'woven seats and baskets',
      'open shelves of rough wood',
    ],
    lighting_approach: ['warm lanterns and candle-like light', 'daylight on rough walls'],
    textures: ['hand-hewn-wood', 'rough-stone', 'coarse-weave'],
    avoid: ['glossy lacquer', 'chrome and glass', 'very formal arrangements'],
    indian_context: [
      'Close to farmhouse and hill-home traditions',
      'Earthy materials age well and hide wear',
    ],
    best_room_types: ['balcony', 'dining', 'kitchen_modular', 'living'],
  },
  {
    slug: 'contemporary-classic',
    display_name: 'Contemporary Classic',
    summary:
      'Wall mouldings and panelling as a calm backdrop, with modern furniture and a deep accent colour.',
    palette: ['#f7f4ee', '#e3cfc4', '#4a5a6a', '#8e9a86', '#9b8a6e'],
    swatch: ['#f7f4ee', '#e3cfc4', '#4a5a6a', '#9b8a6e'],
    materials: ['moulded-panelling', 'statuario-marble', 'brushed-nickel', 'oak-veneer'],
    furniture_language: [
      'modern sofa against panelled walls',
      'slim-legged chairs with clean upholstery',
      'a symmetrical arrangement around a focal wall',
    ],
    lighting_approach: ['wall sconces on the panelling', 'a modern chandelier at the centre'],
    textures: ['moulded-panel', 'silk-sheen'],
    avoid: ['heavy period furniture', 'clashing patterns', 'cluttered walls'],
    indian_context: [
      'Panelling gives plain apartment walls depth without changing the structure',
      'Suits formal living rooms where guests are received',
    ],
    best_room_types: ['living', 'bedroom_master', 'foyer'],
  },
  {
    slug: 'biophilic',
    display_name: 'Biophilic',
    summary:
      'Plants, daylight and natural materials with green accents, so the room feels close to nature.',
    palette: ['#f1efe6', '#a9b88f', '#4f7b4a', '#2f4a33', '#c8a47e'],
    swatch: ['#f1efe6', '#a9b88f', '#4f7b4a', '#c8a47e'],
    materials: ['bamboo', 'rattan', 'cork', 'river-stone'],
    furniture_language: [
      'planters built into shelves and window seats',
      'rattan and bamboo seating',
      'organic, rounded shapes',
    ],
    lighting_approach: ['maximum daylight with light curtains', 'soft warm light among plants'],
    textures: ['natural-fibre', 'leaf-pattern', 'open-grain'],
    avoid: ['blocking windows', 'synthetic plastic plants', 'cold artificial colours'],
    indian_context: [
      'Tulsi, money plant and other common plants fit easily',
      'Natural fibres stay comfortable in humid weather',
    ],
    best_room_types: ['balcony', 'living', 'study_home_office', 'multi_purpose', 'utility'],
  },
];

/** The spec for a slug, or null (a legacy style without a spec, or Auto). */
export function styleSpec(slug: string | null | undefined): StyleSpec | null {
  return STYLE_SPECS.find((s) => s.slug === slug) ?? null;
}

/** Sort order the seed gives each new row; the three existing rows keep theirs. */
export const STYLE_SORT_ORDER: Readonly<Record<StyleSlug, number>> = Object.fromEntries(
  STYLE_SLUGS.map((s, i) => [s, 100 + i * 10]),
) as Record<StyleSlug, number>;

// ---- GET /workspace/styles ---------------------------------------------------------------------

/** One style card: the swatch dots, the name, two or three material words. */
export const WorkspaceStyleItem = z
  .object({
    id: z.uuid(),
    slug: StyleSlug,
    display_name: z.string().min(2).max(40),
    summary: z.string().max(200),
    swatch: z.array(Hex).min(3).max(5),
    /** The swatch's accessible name ("Ivory, teak brown, brass"). */
    swatch_label: z.string().max(200),
    materials: z.array(TagSlug).min(1).max(3),
    best_room_types: z.array(StyleRoomType).min(1).max(8),
  })
  .strict();
export type WorkspaceStyleItem = z.infer<typeof WorkspaceStyleItem>;

export const WorkspaceStyleList = z
  .object({
    items: z.array(WorkspaceStyleItem),
    auto: z.object({ label: z.string().max(40), description: z.string().max(200) }).strict(),
  })
  .strict();
export type WorkspaceStyleList = z.infer<typeof WorkspaceStyleList>;

/** Auto's words on the style card (copy keys `workspace.style.auto*`). */
export const AUTO_STYLE_CARD = {
  label: 'Auto',
  description: 'Tatva picks styles that suit your room and what you have kept.',
} as const;
