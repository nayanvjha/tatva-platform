import type { RoomType } from '@tatva/contracts';
import { type FigureBasis, TATVA_ASSUMPTION } from './sources';

/**
 * DS-051 sub-task 4: Indian storage elements (D-DS-242). Data for the generator and later
 * furnishing (DS-035, DS-036); this prompt places no storage piece in a plan (DS-035's furniture
 * model does not exist yet). Every size names its source or is a labelled Tatva assumption.
 *
 * Only three elements: the loft, the shoe rack and the pooja unit. A crockery unit and utility
 * storage were in the prompt "if sources exist"; no source was read for their sizes, so they are
 * left out (listed in the DS-051 record as "Found, not done").
 */

export type StorageElementId = 'loft' | 'shoe_rack' | 'pooja_unit';

/** One size figure (mm, or a share of a floor), with its source. */
export interface StorageFigure {
  label: string;
  min?: number;
  max?: number;
  unit: 'mm' | 'share_of_floor';
  source: FigureBasis;
}

export interface StorageElement {
  id: StorageElementId;
  label: string;
  /** Where it usually goes, in plain words. */
  placement: string;
  room_types: readonly RoomType[];
  sizes: readonly StorageFigure[];
  /** Clear space it needs in front or below, in plain words with figures in `sizes`. */
  clearance: string;
}

const SIZE_ASSUMPTION = (what: string): FigureBasis => ({
  source_id: TATVA_ASSUMPTION,
  reason: `a working ${what} for planning only; no Indian standard or code value was read (8 Nov 2026)`,
});

export const STORAGE_ELEMENTS: Record<StorageElementId, StorageElement> = {
  loft: {
    id: 'loft',
    label: 'Loft',
    placement:
      'A storage shelf built high on the wall, above a door, a passage or a wardrobe, reached by a ladder.',
    room_types: [
      'bedroom',
      'master_bedroom',
      'kids_bedroom',
      'kitchen',
      'other',
      'utility',
      'foyer',
    ],
    sizes: [
      {
        label: 'Clear headroom under the loft, at least',
        min: 2_200,
        unit: 'mm',
        source: { source_id: 'mbbl-2016', clause: '4.6.1' },
      },
      {
        label: 'Height of the loft itself, at most',
        max: 1_500,
        unit: 'mm',
        source: { source_id: 'mbbl-2016', clause: '4.6.1 and definition 75' },
      },
      {
        label: 'Share of a habitable room floor the loft may cover, at most',
        max: 0.25,
        unit: 'share_of_floor',
        source: { source_id: 'mbbl-2016', clause: '4.6.2' },
      },
      {
        label: 'Depth',
        min: 450,
        max: 600,
        unit: 'mm',
        source: SIZE_ASSUMPTION('depth, matching a wardrobe below'),
      },
    ],
    clearance:
      'Must not block the room ventilation (MBBL 2016 4.6.2); room for a ladder below when it is used.',
  },
  shoe_rack: {
    id: 'shoe_rack',
    label: 'Shoe rack',
    placement:
      'Near the main door, inside the foyer or the living room, so shoes stay at the entrance.',
    room_types: ['foyer', 'living'],
    sizes: [
      { label: 'Depth', min: 300, max: 400, unit: 'mm', source: SIZE_ASSUMPTION('depth') },
      { label: 'Width', min: 600, max: 1_200, unit: 'mm', source: SIZE_ASSUMPTION('width') },
      {
        label: 'Height',
        max: 1_050,
        unit: 'mm',
        source: SIZE_ASSUMPTION('height, below a hand rest'),
      },
    ],
    clearance: 'Clear of the main door swing, with standing room in front to sit or bend.',
  },
  pooja_unit: {
    id: 'pooja_unit',
    label: 'Pooja unit',
    placement:
      'A wall unit for prayer when the home has no pooja room, usually in the living or dining area.',
    room_types: ['living', 'dining', 'kitchen', 'foyer'],
    sizes: [
      { label: 'Width', min: 450, max: 1_200, unit: 'mm', source: SIZE_ASSUMPTION('width') },
      { label: 'Depth', min: 300, max: 450, unit: 'mm', source: SIZE_ASSUMPTION('depth') },
    ],
    clearance:
      'Standing or sitting room in front of it; kept away from bathroom doors (Tatva assumption, a common household wish).',
  },
};

/** The storage elements that belong in a room type. */
export function storageForRoom(type: RoomType): StorageElement[] {
  return Object.values(STORAGE_ELEMENTS).filter((e) => e.room_types.includes(type));
}
