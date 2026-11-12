import type { HomeKind, PlanExtra } from '@tatva/contracts';
import type { PlanRoomKey } from './rooms';
import { type FigureBasis, TATVA_ASSUMPTION } from './sources';

/**
 * DS-051 sub-task 2: Indian home typologies (D-DS-240). Plain descriptions with the context as
 * notes, not numbers, unless a source gives one. `plotted` says whether plot screening (setbacks,
 * coverage, FAR: DS-018) applies; `floors` says whether more than one floor is expected (DS-015,
 * DS-021). `target_overrides` change only Tatva's target sizes (never a minimum) and each is a
 * labelled assumption. `suggested_extras` are offered by the brief wizard, never added silently.
 */

export interface TypologyTarget {
  target_m2: number;
  source: FigureBasis;
}

export interface HomeTypology {
  id: HomeKind;
  label: string;
  /** One line for the brief wizard. */
  description: string;
  /** Where the description comes from. */
  description_source: FigureBasis;
  notes: readonly string[];
  /** Rooms usually found (plain names, for the research document and the wizard). */
  common_rooms: readonly string[];
  /** Plot screening (setbacks, coverage, FAR) applies only to plotted homes. */
  plotted: boolean;
  /** Side open spaces expected on the plot (false for a row house). */
  side_open_space: boolean;
  floors: 'one' | 'one_or_more' | 'usually_more';
  stairs: 'not_expected' | 'when_more_than_one_floor';
  suggested_extras: readonly PlanExtra[];
  target_overrides: Partial<Record<PlanRoomKey, TypologyTarget>>;
}

const VILLA_TARGET_REASON =
  'Tatva working target for a larger detached home, about a sixth above the standard target; no published Indian source gives villa room sizes';

export const HOME_TYPOLOGIES: Record<HomeKind, HomeTypology> = {
  apartment: {
    id: 'apartment',
    label: 'Apartment or flat',
    description: 'A home inside a larger building; you plan inside its outer walls.',
    description_source: { source_id: 'mbbl-2016', clause: 'definition 64 (group housing)' },
    notes: [
      'Built as group housing: more than two homes sharing services on jointly owned land (MBBL 2016 definition 64).',
      'The outer walls, the plot and the setbacks are fixed by the building, so plot screening does not apply.',
      'Carpet area follows the RERA Act 2016 section 2(k).',
    ],
    common_rooms: ['living', 'dining', 'kitchen', 'bedrooms', 'bathrooms', 'balcony', 'utility'],
    plotted: false,
    side_open_space: false,
    floors: 'one',
    stairs: 'not_expected',
    suggested_extras: [],
    target_overrides: {},
  },
  independent_house: {
    id: 'independent_house',
    label: 'Independent house',
    description: 'A house on its own plot, with open space around it.',
    description_source: {
      source_id: 'mbbl-2016',
      clause: 'types of buildings (a), detached building',
    },
    notes: [
      'A detached building has open spaces on all sides within the same plot (MBBL 2016).',
      'Plot screening applies: setbacks, coverage, FAR and height (DS-018).',
      'Often built as G+1 or G+2, each floor its own home, or as a duplex (DS-021).',
      'Also called a kothi in parts of north India (Tatva reading; mapped here in the brief reader).',
    ],
    common_rooms: [
      'foyer',
      'living',
      'dining',
      'kitchen',
      'bedrooms',
      'bathrooms',
      'pooja',
      'store',
      'utility',
    ],
    plotted: true,
    side_open_space: true,
    floors: 'one_or_more',
    stairs: 'when_more_than_one_floor',
    suggested_extras: [],
    target_overrides: {},
  },
  row_house: {
    id: 'row_house',
    label: 'Row house',
    description: 'One of a row of houses sharing side walls, open only at the front and back.',
    description_source: { source_id: 'mbbl-2016', clause: 'definition 107 (row housing)' },
    notes: [
      'A row of houses with only front, rear and interior open spaces (MBBL 2016 definition 107), so no side setback is expected.',
      'Daylight and air come from the front, the back and any inner courtyard; side windows are not expected.',
      'Plot screening applies with the side setback set to what the approved layout allows (DS-018).',
    ],
    common_rooms: ['living', 'dining', 'kitchen', 'bedrooms', 'bathrooms', 'stair', 'pooja'],
    plotted: true,
    side_open_space: false,
    floors: 'usually_more',
    stairs: 'when_more_than_one_floor',
    suggested_extras: [],
    target_overrides: {},
  },
  villa: {
    id: 'villa',
    label: 'Villa',
    description: 'A larger independent house, usually in a gated layout, often on two floors.',
    description_source: {
      source_id: TATVA_ASSUMPTION,
      reason:
        'MBBL 2016 has no villa definition (searched 8 Nov 2026); a market term described in Tatva words',
    },
    notes: [
      'Planned as an independent house: plot screening applies (DS-018).',
      'The wizard suggests a foyer, a study and a balcony; the person can untick them.',
      'Target sizes for the living room and master bedroom are larger Tatva guides; minimums do not change.',
    ],
    common_rooms: [
      'foyer',
      'living',
      'dining',
      'kitchen',
      'bedrooms',
      'bathrooms',
      'study',
      'pooja',
      'balcony',
    ],
    plotted: true,
    side_open_space: true,
    floors: 'usually_more',
    stairs: 'when_more_than_one_floor',
    suggested_extras: ['foyer', 'study', 'balcony'],
    target_overrides: {
      living: {
        target_m2: 20,
        source: { source_id: TATVA_ASSUMPTION, reason: VILLA_TARGET_REASON },
      },
      master_bedroom: {
        target_m2: 16,
        source: { source_id: TATVA_ASSUMPTION, reason: VILLA_TARGET_REASON },
      },
    },
  },
};

/** The display order in the brief wizard. */
export const HOME_TYPOLOGY_ORDER: readonly HomeKind[] = [
  'apartment',
  'independent_house',
  'row_house',
  'villa',
];

/** True for a home on its own plot (independent house, row house, villa). */
export function isPlottedHome(home: HomeKind): boolean {
  return HOME_TYPOLOGIES[home].plotted;
}

/** The typology's target for a room in mm², or null when the standard table applies. */
export function typologyTargetMm2(home: HomeKind, key: PlanRoomKey): number | null {
  const t = HOME_TYPOLOGIES[home].target_overrides[key];
  return t ? Math.round(t.target_m2 * 1_000_000) : null;
}
