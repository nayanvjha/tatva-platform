/**
 * Tatva 2.0 (T2-2): the first slice of the design knowledge module. Pure functions, no AI call.
 *
 * Wording is original. It restates general interior design practice (a dominant, secondary and
 * accent split of colour; value contrast; warm and cool temperature; matching a material to where
 * it is touched and cleaned). The 60/30/10 split is a common rule of thumb, shown with "about",
 * never as a measured figure. Budget is a qualitative band only (D-T2-02): no rupee figures.
 */
import { hexToLab, type Lab } from './colour';
import { PAGE, type CanvasDoc, type Placement } from './canvas';

// Colour

export type PaletteRole = 'main' | 'secondary' | 'accent' | 'anchor' | 'support';

export interface PaletteColour {
  hex: string;
  name: string;
}

export interface RoledColour extends PaletteColour {
  role: PaletteRole;
  /** Short label for the canvas, at most 30 characters, e.g. "Walls, about 60%". */
  label: string;
}

/** The short canvas label of each palette role (also the knowledge engine's palette rows). */
export const PALETTE_ROLE_LABEL: Readonly<Record<PaletteRole, string>> = {
  main: 'Walls, about 60%',
  secondary: 'Fabrics, about 30%',
  accent: 'Accent, about 10%',
  anchor: 'Frames and legs',
  support: 'Wood and trims',
};

/**
 * How `paletteRoles` picks each role, in words (AI3-04 knowledge rows; keep equal to the code).
 */
export const PALETTE_ROLE_JOB: Readonly<Record<PaletteRole, string>> = {
  main: 'The lightest calm colour covers the walls.',
  secondary: 'The next calm colour goes on the large soft surfaces: curtains, upholstery and rugs.',
  accent: 'The most colourful one is the small accent; when none stands out, the darkest one is.',
  anchor: 'A very dark colour that is not the accent anchors frames and legs.',
  support: 'Any colour left supports wood and trims.',
};

/** Chroma of a Lab colour (how colourful it is). */
const chroma = (lab: Lab) => Math.hypot(lab[1], lab[2]);

/** Hue angle in degrees, 0 to 360, from Lab a and b. */
const hueOf = (lab: Lab) => {
  const h = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  return h < 0 ? h + 360 : h;
};

export type Temperature = 'warm' | 'cool' | 'neutral';

/** Warm reds, oranges, yellows and earth tones; cool greens, blues and violets; greys neutral. */
export function temperatureOf(hex: string): Temperature {
  const lab = hexToLab(hex);
  if (chroma(lab) < 6) return 'neutral';
  const h = hueOf(lab);
  return h < 100 || h > 330 ? 'warm' : 'cool';
}

/**
 * Gives each colour a job. The lightest calm colour covers the walls; the next calm one the large
 * soft surfaces; the most colourful one (or the darkest when none stands out) is the accent; a very
 * dark colour that is not the accent anchors frames and legs; anything left supports wood and trims.
 */
export function paletteRoles(colours: readonly PaletteColour[]): RoledColour[] {
  const info = colours.map((c, i) => {
    const lab = hexToLab(c.hex);
    return { c, i, L: lab[0], C: chroma(lab) };
  });
  const roles = new Map<number, PaletteRole>();
  if (info.length === 0) return [];
  const byLight = [...info].sort((a, b) => b.L - a.L || a.C - b.C);
  // Main: the lightest colour that is not loud; fall back to the lightest.
  const main = byLight.find((x) => x.C < 30) ?? byLight[0]!;
  roles.set(main.i, 'main');
  const rest = info.filter((x) => !roles.has(x.i));
  // Accent: the most colourful remaining one if it clearly stands out, else the darkest.
  const loud = [...rest].sort((a, b) => b.C - a.C)[0];
  const darkest = [...rest].sort((a, b) => a.L - b.L)[0];
  const accent = loud && loud.C >= 18 ? loud : darkest;
  if (accent) roles.set(accent.i, 'accent');
  // Secondary: the lightest of what is left.
  const second = byLight.find((x) => !roles.has(x.i));
  if (second) roles.set(second.i, 'secondary');
  for (const x of info) {
    if (roles.has(x.i)) continue;
    roles.set(x.i, x.L < 35 ? 'anchor' : 'support');
  }
  return colours.map((c, i) => {
    const role = roles.get(i)!;
    return { ...c, role, label: PALETTE_ROLE_LABEL[role] };
  });
}

/** One paragraph on why the palette works, at most 500 characters. */
export function paletteWhy(colours: readonly PaletteColour[]): string {
  if (colours.length === 0) return '';
  const roled = paletteRoles(colours);
  const pick = (r: PaletteRole) => roled.filter((c) => c.role === r).map((c) => c.name);
  const cap = (n: string | undefined) => (n ? n.charAt(0).toUpperCase() + n.slice(1) : n);
  const main = cap(pick('main')[0]);
  const second0 = cap(pick('secondary')[0]);
  const accent0 = cap(pick('accent')[0]);
  // A palette may name two colours alike ("white", "white"): say each name once.
  const second = second0 && second0.toLowerCase() !== main?.toLowerCase() ? second0 : undefined;
  const accent =
    accent0 && ![main, second].some((n) => n?.toLowerCase() === accent0.toLowerCase())
      ? accent0
      : undefined;
  const temps = colours.map((c) => temperatureOf(c.hex));
  const warm = temps.filter((t) => t === 'warm').length;
  const cool = temps.filter((t) => t === 'cool').length;
  const mood =
    warm > cool
      ? 'Warm tones: cosy in Indian daylight and warm lamps.'
      : cool > warm
        ? 'Cool tones: calm and fresh; add warm wood so it does not feel cold.'
        : 'Soft neutrals: calm, so the materials do the talking.';
  const ls = colours.map((c) => hexToLab(c.hex)[0]);
  const range = Math.max(...ls) - Math.min(...ls);
  const contrast =
    range >= 40
      ? 'A clear light-to-dark step gives depth.'
      : 'The colours are close in lightness: add texture (cane, linen, grain) so it is not flat.';
  const parts = [
    main ? `${main} on the walls` : null,
    second ? `${second} on fabrics and rugs` : second0 ? 'a near shade on fabrics and rugs' : null,
    accent ? `${accent} as the small accent` : null,
  ].filter(Boolean);
  const split = parts.length
    ? `Why this palette: ${parts.join(', ')} (about 60, 30 and 10, a common designer's split).`
    : 'Why this palette:';
  return `${split} ${mood} ${contrast}`.slice(0, 500);
}

// Materials

export type BudgetBand = 'Economy' | 'Mid' | 'Premium';

export interface MaterialCard {
  name: string;
  finish: string;
  use: string;
  pairs: string;
  avoid: string;
  /** A locally available option that gives a similar look (India-first). */
  local: string;
  band: BudgetBand;
}

/** Keyed by the `tags` material slugs (seed 003). */
export const MATERIAL_CARDS: Readonly<Record<string, MaterialCard>> = {
  oak: {
    name: 'Oak',
    finish: 'matte or oiled',
    use: 'storage fronts, bed frame, side tables',
    pairs: 'cane, linen, brass',
    avoid: 'next to orange teak',
    local: 'oak-look veneer on ply',
    band: 'Mid',
  },
  teak: {
    name: 'Teak',
    finish: 'natural oil, low sheen',
    use: 'door frames, a statement chair, wall battens',
    pairs: 'cane, terracotta, off-white',
    avoid: 'high-gloss polish',
    local: 'sagwan from local mills',
    band: 'Premium',
  },
  walnut: {
    name: 'Walnut',
    finish: 'satin',
    use: 'one feature piece or a TV wall panel',
    pairs: 'brass, cream, sage',
    avoid: 'covering whole walls in a small room',
    local: 'walnut-tone veneer',
    band: 'Premium',
  },
  cane: {
    name: 'Cane',
    finish: 'natural, clear sealed',
    use: 'wardrobe shutters, chair backs, a pendant',
    pairs: 'oak, teak, linen',
    avoid: 'wet areas',
    local: 'Assam or Kerala cane weave',
    band: 'Economy',
  },
  brass: {
    name: 'Brass',
    finish: 'brushed or antique',
    use: 'handles, lamp bases, mirror frame',
    pairs: 'walnut, deep green, marble',
    avoid: 'more than two or three touches in one room',
    local: 'Moradabad brass hardware',
    band: 'Mid',
  },
  marble: {
    name: 'Marble',
    finish: 'honed rather than polished',
    use: 'a console top, side table, window sill',
    pairs: 'brass, walnut, soft white',
    avoid: 'kitchen tops near lemon and vinegar',
    local: 'Indian marble such as Makrana',
    band: 'Premium',
  },
  granite: {
    name: 'Granite',
    finish: 'leathered or honed',
    use: 'kitchen and vanity tops, thresholds',
    pairs: 'oak, white laminate, steel',
    avoid: 'busy speckled granite with busy tiles',
    local: 'South Indian black or grey granite',
    band: 'Mid',
  },
  terracotta: {
    name: 'Terracotta',
    finish: 'sealed matte',
    use: 'a floor tile, planters, a jaali screen',
    pairs: 'teak, cane, off-white lime',
    avoid: 'unsealed tiles in kitchens',
    local: 'handmade clay tiles',
    band: 'Economy',
  },
  terrazzo: {
    name: 'Terrazzo',
    finish: 'polished, small chips',
    use: 'floors, a bathroom wall, a tabletop',
    pairs: 'oak, sage, brass',
    avoid: 'mixing with patterned tiles',
    local: 'Indian in-situ terrazzo or terrazzo-look tile',
    band: 'Mid',
  },
  concrete: {
    name: 'Concrete',
    finish: 'sealed micro-cement',
    use: 'a feature wall, floor, a bathroom',
    pairs: 'warm wood, linen, black metal',
    avoid: 'a whole small bedroom in grey',
    local: 'micro-cement from local applicators',
    band: 'Mid',
  },
  laminate: {
    name: 'Laminate',
    finish: 'suede or soft matte',
    use: 'wardrobe and kitchen shutters',
    pairs: 'oak-look, white, one accent colour',
    avoid: 'high-gloss in sunny rooms (shows marks)',
    local: 'Indian laminate brands, 1 mm',
    band: 'Economy',
  },
  birch: {
    name: 'Birch',
    finish: 'pale, clear matte',
    use: 'shelving, a bed frame, a light dining table',
    pairs: 'white, wool, black metal',
    avoid: 'yellowing gloss varnish',
    local: 'birch-look ply or rubberwood',
    band: 'Mid',
  },
  ash: {
    name: 'Ash',
    finish: 'whitewashed or natural matte',
    use: 'chairs, open shelves, a bench',
    pairs: 'linen, stone, soft grey',
    avoid: 'dark stains that hide the grain',
    local: 'rubberwood or ash-look veneer',
    band: 'Mid',
  },
  sheesham: {
    name: 'Sheesham',
    finish: 'natural oil or honey polish',
    use: 'a sideboard, bed, coffee table',
    pairs: 'cane, brass, block-print cotton',
    avoid: 'pairing with another strong wood grain',
    local: 'Rajasthan and Punjab sheesham makers',
    band: 'Mid',
  },
  linen: {
    name: 'Linen',
    finish: 'washed, natural slub',
    use: 'curtains, cushion covers, a sofa slipcover',
    pairs: 'oak, cane, lime plaster',
    avoid: 'sunny windows without a lining (fades)',
    local: 'Indian linen and linen-cotton blends',
    band: 'Mid',
  },
  cotton: {
    name: 'Cotton',
    finish: 'handloom or block print',
    use: 'bedding, cushions, a dhurrie',
    pairs: 'teak, cane, terracotta',
    avoid: 'too many busy prints in one room',
    local: 'handloom and block-print cotton',
    band: 'Economy',
  },
  wool: {
    name: 'Wool',
    finish: 'flat weave or low pile',
    use: 'a rug, a throw',
    pairs: 'birch, oak, linen',
    avoid: 'deep pile in humid, dusty rooms',
    local: 'Bhadohi or Panipat rugs',
    band: 'Mid',
  },
  jute: {
    name: 'Jute',
    finish: 'natural, braided',
    use: 'a rug, baskets, a pendant shade',
    pairs: 'teak, cotton, terracotta',
    avoid: 'damp floors',
    local: 'Bengal jute',
    band: 'Economy',
  },
  velvet: {
    name: 'Velvet',
    finish: 'soft sheen',
    use: 'one accent chair or cushions',
    pairs: 'brass, walnut, deep green',
    avoid: 'a whole sofa in a dusty, sunny room',
    local: 'cotton velvet from Indian mills',
    band: 'Mid',
  },
  leather: {
    name: 'Leather',
    finish: 'aniline or semi-aniline',
    use: 'a lounge chair, a bench seat',
    pairs: 'walnut, wool, black metal',
    avoid: 'direct sun all day',
    local: 'Kanpur or Chennai leather, or good leatherette',
    band: 'Premium',
  },
  ceramic: {
    name: 'Ceramic',
    finish: 'matte glaze',
    use: 'lamps, vases, a backsplash or bathroom wall',
    pairs: 'oak, linen, terracotta',
    avoid: 'glossy tiles on a sunny feature wall',
    local: 'Khurja pottery and Indian tile makers',
    band: 'Economy',
  },
  limestone: {
    name: 'Limestone',
    finish: 'honed',
    use: 'a floor, a window sill, a console top',
    pairs: 'oak, linen, brass',
    avoid: 'kitchen tops (it stains)',
    local: 'Kota or Jaisalmer stone',
    band: 'Mid',
  },
  stone: {
    name: 'Stone',
    finish: 'honed or leathered',
    use: 'a floor, a counter, a feature wall',
    pairs: 'warm wood, linen, brass',
    avoid: 'too many stone types in one room',
    local: 'Kota, Jaisalmer or Indian granite',
    band: 'Mid',
  },
  glass: {
    name: 'Glass',
    finish: 'clear or fluted',
    use: 'shutters, a partition, a side table',
    pairs: 'black metal, oak, stone',
    avoid: 'glass tops where children play',
    local: 'toughened or fluted glass from local glaziers',
    band: 'Mid',
  },
  iron: {
    name: 'Black metal',
    finish: 'powder-coated matte',
    use: 'lamp frames, legs, a shelf bracket',
    pairs: 'oak, concrete, linen',
    avoid: 'bare iron near the sea (rust)',
    local: 'powder-coated MS from local fabricators',
    band: 'Economy',
  },
  plaster: {
    name: 'Lime plaster',
    finish: 'soft limewash',
    use: 'a feature wall or the whole room',
    pairs: 'teak, cane, terracotta',
    avoid: 'wet walls behind a shower',
    local: 'Indian lime plaster or textured emulsion',
    band: 'Mid',
  },
  bamboo: {
    name: 'Bamboo',
    finish: 'natural, clear sealed',
    use: 'blinds, a screen, a pendant',
    pairs: 'cotton, terracotta, teak',
    avoid: 'wet areas without sealing',
    local: 'North-east Indian bamboo craft',
    band: 'Economy',
  },
  veneer: {
    name: 'Veneer',
    finish: 'matte PU',
    use: 'wardrobe fronts, panelling, a bed back',
    pairs: 'brass, linen, cane',
    avoid: 'damp walls without a gap',
    local: 'natural veneer on BWP ply',
    band: 'Mid',
  },
};

/** A card note for one material, at most 500 characters. */
export function materialNote(slug: string, fallbackName: string): string {
  const m = MATERIAL_CARDS[slug];
  if (!m) {
    return `${fallbackName}: use it where it is seen and touched, in one or two places, so it reads as a choice.`;
  }
  return [
    `${m.name}, ${m.finish}: ${m.use}.`,
    `With ${m.pairs}; avoid ${m.avoid}.`,
    `Local: ${m.local}. ${m.band} budget.`,
  ]
    .join(' ')
    .slice(0, 500);
}

/**
 * T2-5: the material card for a material word or slug ("light-oak", "walnut veneer", "carved teak"),
 * by the card's name or key as a whole word, in card order; null when no card matches.
 */
export function materialCardFor(text: string): { slug: string; card: MaterialCard } | null {
  const t = text.toLowerCase().replace(/[_-]+/g, ' ');
  for (const [slug, card] of Object.entries(MATERIAL_CARDS)) {
    if (new RegExp(`\\b(${card.name.toLowerCase()}|${slug})\\b`).test(t)) return { slug, card };
  }
  return null;
}

// The composed moodboard canvas

export type NoteSection = 'palette' | 'material' | 'direction' | 'other';

export interface ComposeInput {
  title: string;
  subtitle?: string | null;
  swatches: { itemId: string; hex: string; name: string }[];
  notes: { itemId: string; text: string; section: NoteSection }[];
  /**
   * T2-3b: the concept's AI picture, the hero of the page, right under the title. `aspect` is its
   * width over height (the box keeps it, so the picture is never stretched).
   */
  image?: { itemId: string; aspect: number } | null;
}

/** T2-3b: the tallest the hero picture may stand; it steps down when sections would drop off. */
export const HERO_MAX_H = 200;

/** A stable placement id `p_` plus 10 base-36 characters (D-A4-24 shape). */
function placementId(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return `p_${(h1.toString(36) + h2.toString(36)).padEnd(10, '0').slice(0, 10)}`;
}

/** Note text size and leading as drawn on the phone (theme CANVAS_NOTE_TYPE, CANVAS_LEADING). */
const NOTE_TYPE = 15;
const LEADING = 1.3;
const NOTE_PAD = 12;

/** Height that fits the note text at width w, estimated like the phone's NoteFace. */
export function noteHeight(text: string, w: number): number {
  const perLine = Math.max(1, Math.floor((w - NOTE_PAD * 2) / (NOTE_TYPE * 0.5)));
  // Exactly the phone's own line estimate (NoteFace), so the phone never folds the text; real
  // glyphs are narrower than this estimate, so the text always fits.
  const lines = Math.max(1, Math.ceil(text.length / perLine));
  return Math.ceil(NOTE_PAD * 2 + lines * NOTE_TYPE * LEADING);
}

const label = (
  seed: string,
  text: string,
  box: { x: number; y: number; w: number; h: number },
  size: 'title' | 'heading' | 'body' | 'caption' | 'eyebrow',
  colour: 'ink' | 'graphite' | 'bronze' = 'ink',
): Placement => ({
  id: placementId(`label:${seed}`),
  kind: 'label',
  ...box,
  caption: false,
  text: text.trim().slice(0, 80) || ' ',
  // IBM Plex Sans for every label: the PDF export drew a Spectral title with broken glyphs
  // (staging export of 27 Nov).
  font: 'plex',
  size,
  colour,
  align: 'left',
});

/**
 * Lays a made-with-AI board out on a portrait page, so it never opens as a blank canvas: title,
 * the concept picture when there is one (T2-3b), the concept summary, palette with each colour's job, why the palette works, a card per material
 * in two or three columns, then the direction notes. Sections with nothing in them are skipped; a
 * note that would run off the page stays in the item tray.
 */
export function composeMoodboardCanvas(input: ComposeInput): CanvasDoc {
  if (!input.image) return layout(input, 0);
  // T2-3b: the tallest hero that still leaves room for every section that has something in it
  // (at least one material card when there are materials); else the one that places the most.
  let best: { doc: CanvasDoc; placed: number } | null = null;
  for (const cap of HERO_STEPS) {
    const doc = layout(input, cap);
    const placed = doc.placements.filter((p) => p.kind === 'item').length;
    if (sectionsShown(input, doc)) return doc;
    if (!best || placed > best.placed) best = { doc, placed };
  }
  return best!.doc;
}

/** T2-3b: the hero heights tried, tallest first. */
const HERO_STEPS = [HERO_MAX_H, 180, 160, 140];

/** Whether each non-empty section has at least one of its items on the page. */
function sectionsShown(input: ComposeInput, doc: CanvasDoc): boolean {
  const on = new Set(doc.placements.flatMap((p) => (p.kind === 'item' ? [p.item_id] : [])));
  const sections: NoteSection[] = ['other', 'palette', 'material', 'direction'];
  return sections.every((sec) => {
    const ids = input.notes.filter((n) => n.section === sec).map((n) => n.itemId);
    return ids.length === 0 || ids.some((id) => on.has(id));
  });
}

function layout(input: ComposeInput, heroMax: number): CanvasDoc {
  const page = PAGE.portrait;
  const m = 24;
  const w = page.w - m * 2;
  const out: Placement[] = [];
  let y = m;
  out.push(label('title', input.title, { x: m, y, w, h: 44 }, 'title'));
  y += 46;
  const summaries = input.notes.filter((x) => x.section === 'other');
  let summaryBeside = false;
  // T2-3b: the concept picture first, at its own proportions; its caption (Made with AI,
  // "Concept. Not to scale." in the PDF) sits under it. When the picture is narrower than the
  // page and the first summary fits beside it, the summary goes to its right; else the picture
  // is centred and the summary follows under it.
  if (input.image && heroMax > 0) {
    const aspect =
      Number.isFinite(input.image.aspect) && input.image.aspect > 0 ? input.image.aspect : 4 / 3;
    let iw = w;
    let ih = Math.round(iw / aspect);
    if (ih > heroMax) {
      ih = heroMax;
      iw = Math.round(ih * aspect);
    }
    const sideW = w - iw - 12;
    const first = summaries[0];
    summaryBeside = first !== undefined && sideW >= 180 && noteHeight(first.text, sideW) <= ih;
    out.push({
      id: placementId(`item:${input.image.itemId}`),
      kind: 'item',
      item_id: input.image.itemId,
      x: summaryBeside ? m : m + Math.round((w - iw) / 2),
      y,
      w: iw,
      h: ih,
      crop: null,
      keep_proportions: true,
      caption: true,
    });
    if (summaryBeside) {
      out.push({
        id: placementId(`item:${first!.itemId}`),
        kind: 'item',
        item_id: first!.itemId,
        x: m + iw + 12,
        y,
        w: sideW,
        h: noteHeight(first!.text, sideW),
        crop: null,
        keep_proportions: false,
        caption: false,
      });
    }
    y += ih + 22;
  }
  if (input.subtitle && input.subtitle.trim()) {
    out.push(label('subtitle', input.subtitle, { x: m, y, w, h: 22 }, 'body', 'graphite'));
    y += 30;
  }
  y += 4;

  // The concept ("other" notes: the design summary) comes first, under the title.
  for (const n of summaryBeside ? summaries.slice(1) : summaries) {
    const h = noteHeight(n.text, w);
    if (y + h > page.h - m) break;
    out.push({
      id: placementId(`item:${n.itemId}`),
      kind: 'item',
      item_id: n.itemId,
      x: m,
      y,
      w,
      h,
      crop: null,
      keep_proportions: false,
      caption: false,
    });
    y += h + 10;
  }

  if (input.swatches.length > 0) {
    out.push(label('palette', 'COLOUR PALETTE', { x: m, y, w, h: 16 }, 'eyebrow', 'bronze'));
    y += 24;
    // One cell per colour across the page: the square, then the name and hex the canvas draws
    // under it, then the colour's job, all within the cell so neighbours never overprint.
    const n = input.swatches.length;
    const pitch = Math.min(96, Math.floor(w / n));
    const side = Math.min(60, pitch - 12);
    const roled = paletteRoles(input.swatches);
    input.swatches.forEach((s, i) => {
      const x = m + i * pitch;
      out.push({
        id: placementId(`item:${s.itemId}`),
        kind: 'item',
        item_id: s.itemId,
        x,
        y,
        w: side,
        h: side,
        crop: null,
        keep_proportions: true,
        caption: true,
      });
      out.push(
        label(
          `role:${s.itemId}`,
          roled[i]!.label,
          { x, y: y + side + 32, w: pitch - 8, h: 36 },
          'caption',
          'graphite',
        ),
      );
    });
    y += side + 32 + 40;
  }

  const notes = (section: NoteSection) => input.notes.filter((n) => n.section === section);
  const bottom = page.h - m;
  const note = (n: { itemId: string }, x: number, top: number, bw: number, bh: number) => {
    out.push({
      id: placementId(`item:${n.itemId}`),
      kind: 'item',
      item_id: n.itemId,
      x,
      y: top,
      w: bw,
      h: bh,
      crop: null,
      keep_proportions: false,
      caption: false,
    });
  };
  // A note that would run past the page stays off it (in the item tray) rather than hang over.
  const full = (n: { itemId: string; text: string }) => {
    const h = noteHeight(n.text, w);
    if (y + h > bottom) return;
    note(n, m, y, w, h);
    y += h + 10;
  };
  for (const n of notes('palette')) full(n);

  const materials = notes('material');
  const rest = [...notes('direction')];
  if (materials.length > 0) {
    const top = y + 4 + 24;
    // Two or three columns, whichever puts more notes on the page (then the shorter page).
    const tries = [2, 3].map((cols) => grid(cols, materials, rest, top));
    const best = tries.sort((a, b) => b.placed.length - a.placed.length || a.y - b.y)[0]!;
    // The heading only over a card that made it on the page (T2-3b), never on its own.
    if (best.placed.some((p) => materials.some((mt) => mt.itemId === p.itemId))) {
      out.push(
        label(
          'materials',
          'MATERIALS AND WHERE THEY GO',
          { x: m, y: y + 4, w, h: 16 },
          'eyebrow',
          'bronze',
        ),
      );
      for (const p of best.placed) note(p, p.x, p.y, p.w, p.h);
      y = best.y;
      rest.splice(0, best.used);
    }
  }
  for (const n of rest) full(n);
  return { orientation: 'portrait', background: 'ivory', placements: out };
}

interface Cell {
  itemId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Materials in `cols` columns from `top`; the first direction note takes a free cell of the last
 * row, then the rest go full width. Returns what fits above the page margin and the next y.
 */
function grid(
  cols: number,
  materials: readonly { itemId: string; text: string }[],
  rest: readonly { itemId: string; text: string }[],
  top: number,
): { placed: Cell[]; y: number; used: number } {
  const page = PAGE.portrait;
  const m = 24;
  const w = page.w - m * 2;
  const gap = 10;
  const bottom = page.h - m;
  const colW = Math.floor((w - gap * (cols - 1)) / cols);
  const cells = [...materials];
  let used = 0;
  // The first direction note may take the free cell of the last row, but only when it is no taller
  // there than the materials beside it (a long note in a narrow cell would push the row off).
  if (cells.length % cols !== 0 && rest.length > 0) {
    const lastRow = cells.slice(cells.length - (cells.length % cols));
    const rowH = Math.max(...lastRow.map((n) => noteHeight(n.text, colW)));
    if (noteHeight(rest[0]!.text, colW) <= rowH) {
      cells.push(rest[0]!);
      used = 1;
    }
  }
  const placed: Cell[] = [];
  let y = top;
  for (let i = 0; i < cells.length; i += cols) {
    const row = cells.slice(i, i + cols);
    const h = Math.max(...row.map((n) => noteHeight(n.text, colW)));
    if (y + h > bottom) {
      if (used && i + cols >= cells.length) used = 0;
      break;
    }
    row.forEach((n, j) =>
      placed.push({ itemId: n.itemId, x: m + j * (colW + gap), y, w: colW, h }),
    );
    y += h + gap;
  }
  for (const n of rest.slice(used)) {
    const h = noteHeight(n.text, w);
    if (y + h > bottom) break;
    placed.push({ itemId: n.itemId, x: m, y, w, h });
    y += h + 10;
    used += 1;
  }
  return { placed, y, used };
}
