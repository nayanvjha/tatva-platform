import type {
  Facing,
  HomeRequirements,
  RequirementField,
  RequirementPatch,
} from '@tatva/contracts';
import { PLOT_MAX_MM, PLOT_MIN_MM } from '../brief-draft';
import { cityQuestion } from './city';
import { LIGHT_WISH_RE } from './read-requirements';

/**
 * BF-031 (D-BF-0315, D-BF-0316, REVIEW): the next essential question for the beginner
 * conversation, or none. Order (spec `04` section 1): plot, floors, bedrooms, parking (only when
 * the person said "parking" with no count), facing (only when Vastu is wanted or a wish is about
 * sun, light or direction). It never asks about budget, kitchen, bathrooms, home kind or Vastu
 * mode (the Vastu question is BF-193's). Every option carries a `RequirementPatch` whose quote is
 * the option's label, applied as `answered`. Strings are in the BF-010 copy deck under
 * `question.*`. Pure and deterministic.
 */

export interface PlannedQuestionOption {
  id: string;
  label: string;
  /** Picture key for BF-021 (`plot-30x40`, `floors-2`, `compass-e`). */
  picture: string;
  patch: RequirementPatch;
}

export interface PlannedQuestion {
  field: RequirementField;
  text: string;
  options: PlannedQuestionOption[];
  allowNotSure: true;
  allowType: true;
  /** What Tatva says when the person picks "I'm not sure", where it is not the shared reply. */
  notSureText?: string;
  /** True when no design can be made without the answer (the plot). */
  blocking: boolean;
  /** BF-121: an optional question ("Make my designs" stays offered while it is open). */
  optional?: true;
  /** BF-121: the card also offers "Skip" (same as "I'm not sure": nothing is assumed). */
  allowSkip?: true;
  /** BF-121: the label of the type button, where it is not "Type my answer". */
  typeLabel?: string;
}

export interface QuestionState {
  asked: RequirementField[];
  notSure: RequirementField[];
  pending?: RequirementField[];
}

/** The exact question strings (copy deck keys `question.*`). */
export const PLANNED_QUESTION_TEXT = {
  plot: 'How big is your plot? Tell me the width and the depth, for example 30 by 40 feet.',
  plotFlat: 'How big is your flat? Tell me the width and the depth, for example 30 by 40 feet.',
  plotFromArea: 'You said your plot is {area}. How wide is it at the front, and how deep?',
  plotGaj:
    'Tatva is not sure how big one gaj is where you live. Please give the width and the depth in feet or metres.',
  plotNotSure:
    'Tatva needs the plot size to draw your home. You can find it on your property papers, or measure it. You can also upload a plan you have.',
  floors: 'How many floors would you like?',
  bedrooms: 'How many bedrooms would you like?',
  parking: 'How many cars should the parking fit?',
  facing: 'Which way does the front of your house face?',
} as const;

const FT = 304.8;

/** Common test sizes from `15` section 2 (not market data). */
const PLOT_SIZES_FT: [number, number][] = [
  [20, 30],
  [30, 40],
  [30, 50],
  [40, 60],
];

/** Front widths tried for an area (D-BF-0316). */
const AREA_WIDTHS_FT = [20, 25, 30, 40, 50];
const AREA_WIDTHS_M = [6, 9, 12, 15];
const MAX_AREA_OPTIONS = 4;

const answered = (field: RequirementField, label: string) => [{ field, quote: label }];

function plotOption(w: number, d: number, unit: 'ft' | 'm'): PlannedQuestionOption | null {
  const k = unit === 'ft' ? FT : 1_000;
  const width_mm = Math.round(w * k);
  const depth_mm = Math.round(d * k);
  if ([width_mm, depth_mm].some((v) => v < PLOT_MIN_MM || v > PLOT_MAX_MM)) return null;
  const label = `${w} x ${d} ${unit}`;
  return {
    id: `plot-${w}x${d}${unit === 'm' ? '-m' : ''}`,
    label,
    picture: `plot-${w}x${d}${unit === 'm' ? '-m' : ''}`,
    patch: {
      plot: { width_mm, depth_mm },
      units: unit === 'ft' ? 'imperial' : 'metric',
      quotes: [
        { field: 'plot', quote: label },
        { field: 'units', quote: label },
      ],
    },
  };
}

/**
 * Width and depth pairs whose product is exactly the stated area: front widths 20, 25, 30, 40 and
 * 50 ft (6, 9, 12 and 15 m for square metres), a whole-number depth from 20 to 200 ft (6 to 60 m)
 * inside the brief's plot range, at most four (D-BF-0316). Square yards are worked in feet
 * (1 sq yd is exactly 9 sq ft). Gaj has none.
 */
export function plotOptionsFromArea(area: NonNullable<HomeRequirements['plot_area']>) {
  if (area.unit === 'gaj') return [];
  const metric = area.unit === 'sq_m';
  const total = area.unit === 'sq_yd' ? area.value * 9 : area.value;
  const widths = metric ? AREA_WIDTHS_M : AREA_WIDTHS_FT;
  const [minD, maxD] = metric ? [6, 60] : [20, 200];
  const out: PlannedQuestionOption[] = [];
  for (const w of widths) {
    const d = total / w;
    if (!Number.isInteger(d) || d < minD || d > maxD) continue;
    const o = plotOption(w, d, metric ? 'm' : 'ft');
    if (o) out.push(o);
    if (out.length >= MAX_AREA_OPTIONS) break;
  }
  return out;
}

const AREA_WORDS: Record<NonNullable<HomeRequirements['plot_area']>['unit'], string> = {
  sq_ft: 'sq ft',
  sq_yd: 'sq yd',
  sq_m: 'sq m',
  gaj: 'gaj',
};

function plotQuestion(req: HomeRequirements): PlannedQuestion {
  const base = {
    field: 'plot' as const,
    allowNotSure: true as const,
    allowType: true as const,
    notSureText: PLANNED_QUESTION_TEXT.plotNotSure,
    blocking: true,
  };
  const area = req.plot_area;
  if (area?.unit === 'gaj') return { ...base, text: PLANNED_QUESTION_TEXT.plotGaj, options: [] };
  if (area) {
    const words = `${area.value.toLocaleString('en-IN')} ${AREA_WORDS[area.unit]}`;
    return {
      ...base,
      text: PLANNED_QUESTION_TEXT.plotFromArea.replace('{area}', words),
      options: plotOptionsFromArea(area),
    };
  }
  return {
    ...base,
    text: req.home === 'apartment' ? PLANNED_QUESTION_TEXT.plotFlat : PLANNED_QUESTION_TEXT.plot,
    options: PLOT_SIZES_FT.map(([w, d]) => plotOption(w, d, 'ft')!),
  };
}

const simple = (
  field: RequirementField,
  text: string,
  options: {
    id: string;
    label: string;
    picture: string;
    value: Omit<RequirementPatch, 'quotes'>;
  }[],
): PlannedQuestion => ({
  field,
  text,
  options: options.map((o) => ({
    id: o.id,
    label: o.label,
    picture: o.picture,
    patch: { ...o.value, quotes: answered(field, o.label) },
  })),
  allowNotSure: true,
  allowType: true,
  blocking: false,
});

const FACINGS: [Facing, string, string][] = [
  ['north', 'North', 'compass-n'],
  ['east', 'East', 'compass-e'],
  ['south', 'South', 'compass-s'],
  ['west', 'West', 'compass-w'],
];

/**
 * The next essential question, or null when nothing essential is missing. A field is skipped when
 * it is in `asked` or `notSure`, or has a `said` or `answered` source.
 */
export function planQuestions(req: HomeRequirements, state: QuestionState): PlannedQuestion | null {
  const skip = (f: RequirementField) => {
    const kind = req.sources[f]?.kind;
    return (
      state.asked.includes(f) || state.notSure.includes(f) || kind === 'said' || kind === 'answered'
    );
  };

  if (req.plot === null && !skip('plot')) return plotQuestion(req);

  if (req.floors === null && req.home !== 'apartment' && !skip('floors'))
    return simple('floors', PLANNED_QUESTION_TEXT.floors, [
      {
        id: 'floors-1',
        label: 'One floor',
        picture: 'floors-1',
        value: { floors: { count: 1, layout: 'single' } },
      },
      {
        id: 'floors-2',
        label: 'Two floors (ground and first)',
        picture: 'floors-2',
        value: { floors: { count: 2, layout: 'g_plus' } },
      },
      {
        id: 'floors-3',
        label: 'Three floors (ground and two more)',
        picture: 'floors-3',
        value: { floors: { count: 3, layout: 'g_plus' } },
      },
    ]);

  if (req.bedrooms === null && !skip('bedrooms'))
    return simple(
      'bedrooms',
      PLANNED_QUESTION_TEXT.bedrooms,
      [1, 2, 3, 4].map((n) => ({
        id: `bedrooms-${n}`,
        label: n === 1 ? '1 bedroom' : `${n} bedrooms`,
        picture: `bedrooms-${n}`,
        value: { bedrooms: n },
      })),
    );

  if (
    req.parking_cars === null &&
    (state.pending ?? []).includes('parking_cars') &&
    !skip('parking_cars')
  )
    return simple('parking_cars', PLANNED_QUESTION_TEXT.parking, [
      { id: 'parking-1', label: 'One car', picture: 'parking-1', value: { parking_cars: 1 } },
      { id: 'parking-2', label: 'Two cars', picture: 'parking-2', value: { parking_cars: 2 } },
      {
        id: 'parking-0',
        label: 'No parking after all',
        picture: 'parking-0',
        value: { parking_cars: 0 },
      },
    ]);

  const wantsDirection =
    req.vastu_mode === 'follow' ||
    req.vastu_mode === 'practical' ||
    req.wishes.some((w) => LIGHT_WISH_RE.test(w));
  if (req.facing === null && wantsDirection && !skip('facing'))
    return simple(
      'facing',
      PLANNED_QUESTION_TEXT.facing,
      FACINGS.map(([facing, label, picture]) => ({
        id: picture,
        label,
        picture,
        value: { facing },
      })),
    );

  // BF-121: the optional city question, last, at most once.
  return cityQuestion(req, skip);
}
