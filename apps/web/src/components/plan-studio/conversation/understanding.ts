import type { HomeRequirements, RequirementField } from '@tatva/contracts';
import { roomSize } from '../units-display';
import { CONV_COPY as C, fill } from './copy';

/**
 * BF-021: the lines of the understanding card ("Here is what I understood"), one per field, each
 * with its badge: "You said" (sources `said` and `answered`, with the quote), "Tatva assumed"
 * (`assumed`) or "Not known yet" (no value). Sizes are in the person's units. Pure.
 *
 * A card is kept in its turn's `text` as one line per field, `badge<TAB>line<TAB>quote`, so an
 * earlier card still shows what was understood at that moment after a reload. Older or other
 * turns without tabs are shown as plain lines.
 */
export type LineBadge = 'said' | 'assumed' | 'unknown';

export interface UnderstandingLine {
  field: RequirementField;
  /** "Plot: 30 ft x 40 ft", or the bare label when not known yet. */
  text: string;
  badge: LineBadge;
  quote: string | null;
}

export const BADGE_TEXT: Record<LineBadge, string> = {
  said: C['badge.said'],
  assumed: C['badge.assumed'],
  unknown: C['badge.unknown'],
};

const HOME_WORDS: Record<NonNullable<HomeRequirements['home']>, string> = {
  independent_house: 'independent house',
  apartment: 'flat',
  row_house: 'row house',
  villa: 'villa',
};

const EXTRA_WORDS: Record<HomeRequirements['extras'][number], string> = {
  pooja: 'pooja room',
  study: 'study',
  utility: 'utility',
  store: 'store room',
  balcony: 'balcony',
  foyer: 'foyer',
};

const AREA_WORDS: Record<NonNullable<HomeRequirements['plot_area']>['unit'], string> = {
  sq_ft: 'sq ft',
  sq_yd: 'sq yd',
  sq_m: 'sq m',
  gaj: 'gaj',
};

const VASTU_WORDS: Record<HomeRequirements['vastu_mode'], string | null> = {
  follow: 'follow Vastu',
  practical: 'consider Vastu where practical',
  off: 'no Vastu',
  unknown: null,
};

const UNIT_WORDS: Record<HomeRequirements['units'], string> = {
  imperial: 'feet and inches',
  metric: 'metres',
  both: 'feet and metres',
};

/** "two (ground and first)": the floors in words. */
export function floorsWords(f: NonNullable<HomeRequirements['floors']>): string {
  if (f.layout === 'duplex') return 'two (duplex)';
  if (f.count === 1) return 'one';
  if (f.count === 2) return 'two (ground and first)';
  return 'three (ground and two more)';
}

export const parkingWords = (n: 0 | 1 | 2): string =>
  n === 0 ? 'none' : n === 1 ? 'one car' : 'two cars';

/** The value of one field in homeowner words, or null when it is not known yet. */
export function valueWords(req: HomeRequirements, field: RequirementField): string | null {
  const units = req.units === 'metric' ? 'metric' : 'imperial';
  switch (field) {
    case 'home':
      return req.home ? HOME_WORDS[req.home] : null;
    case 'plot':
      return req.plot ? roomSize(req.plot.width_mm, req.plot.depth_mm, units) : null;
    case 'plot_area':
      return req.plot_area
        ? `${req.plot_area.value.toLocaleString('en-IN')} ${AREA_WORDS[req.plot_area.unit]}`
        : null;
    case 'floors':
      return req.floors ? floorsWords(req.floors) : null;
    case 'bedrooms':
      return req.bedrooms === null ? null : String(req.bedrooms);
    case 'bathrooms':
      return req.bathrooms === null ? null : String(req.bathrooms);
    case 'kitchen':
      return req.kitchen;
    case 'parking_cars':
      return req.parking_cars === null ? null : parkingWords(req.parking_cars);
    case 'facing':
      return req.facing;
    case 'extras':
      return req.extras.length ? req.extras.map((e) => EXTRA_WORDS[e]).join(', ') : null;
    case 'elder_bedroom_ground':
      return req.elder_bedroom_ground === null ? null : req.elder_bedroom_ground ? 'yes' : 'no';
    case 'vastu_mode':
      return VASTU_WORDS[req.vastu_mode];
    case 'budget':
      return req.budget === 'unknown' ? null : req.budget;
    case 'units':
      return UNIT_WORDS[req.units];
    default:
      return null;
  }
}

const LABEL: Partial<Record<RequirementField, string>> = {
  home: C['understanding.line.home'],
  plot: C['understanding.line.plot'],
  plot_area: C['understanding.line.plot_area'],
  floors: C['understanding.line.floors'],
  bedrooms: C['understanding.line.bedrooms'],
  bathrooms: C['understanding.line.bathrooms'],
  kitchen: C['understanding.line.kitchen'],
  parking_cars: C['understanding.line.parking'],
  facing: C['understanding.line.facing'],
  extras: C['understanding.line.extras'],
  elder_bedroom_ground: C['understanding.line.elders'],
  vastu_mode: C['understanding.line.vastu'],
  budget: C['understanding.line.budget'],
  units: C['understanding.line.units'],
};

/**
 * The card's lines. Always: home, plot, floors, bedrooms, bathrooms, kitchen, front, Vastu,
 * budget and units. Only when known (or asked about): the plot area, parking, extra rooms and the
 * elders' bedroom.
 */
export function understandingLines(
  req: HomeRequirements,
  pending: readonly RequirementField[] = [],
): UnderstandingLine[] {
  const fields: RequirementField[] = ['home', 'plot'];
  if (req.plot_area) fields.push('plot_area');
  fields.push('floors', 'bedrooms', 'bathrooms', 'kitchen');
  if (req.parking_cars !== null || pending.includes('parking_cars')) fields.push('parking_cars');
  fields.push('facing');
  if (req.extras.length) fields.push('extras');
  if (req.elder_bedroom_ground !== null) fields.push('elder_bedroom_ground');
  fields.push('vastu_mode', 'budget', 'units');
  return fields.map((field) => {
    const label = LABEL[field]!;
    const value = valueWords(req, field);
    const src = req.sources[field];
    if (value === null) return { field, text: label, badge: 'unknown', quote: null };
    const said = src?.kind === 'said' || src?.kind === 'answered';
    return {
      field,
      text: `${label}: ${value}`,
      badge: said ? 'said' : 'assumed',
      quote: said ? src.quote : null,
    };
  });
}

const BADGES: LineBadge[] = ['said', 'assumed', 'unknown'];

/** The card as turn text. Tabs and new lines inside a quote are made spaces. */
export function linesToText(lines: readonly UnderstandingLine[]): string {
  const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ');
  return lines
    .map((l) => [l.badge, clean(l.text), l.quote ? clean(l.quote) : ''].join('\t'))
    .join('\n')
    .slice(0, 2_000);
}

/** The card back from turn text, or null when the text is not a card (plain lines). */
export function linesFromText(text: string): Omit<UnderstandingLine, 'field'>[] | null {
  const rows = text.split('\n').filter((l) => l.trim());
  const out: Omit<UnderstandingLine, 'field'>[] = [];
  for (const row of rows) {
    const [badge, line, quote] = row.split('\t');
    if (!BADGES.includes(badge as LineBadge) || !line) return null;
    out.push({ badge: badge as LineBadge, text: line, quote: quote ? quote : null });
  }
  return out.length ? out : null;
}

/** What a screen reader hears for the card: the title and each line with its badge. */
export function cardAnnouncement(lines: readonly UnderstandingLine[]): string {
  return [C['understanding.title'], ...lines.map((l) => `${l.text}. ${BADGE_TEXT[l.badge]}.`)].join(
    ' ',
  );
}

/** The quote line under a "You said" line. */
export const quoteText = (quote: string) => fill(C['understanding.quote'], { quote });
