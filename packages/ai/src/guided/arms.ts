import { knowledgeContextBlock, type KnowledgeContextItem } from '../knowledge/context-block';
import { KNOWLEDGE_SEED_ITEMS, type KnowledgeSeedItem } from '../knowledge/seed';
import type { LineDrawing } from './guide-image';

/**
 * IE-M5 step 2: the comparison ladder of TATVA-INTELLIGENCE-ENGINE/14 ("Arm A to F"), as the words
 * and inputs each arm sends for one benchmark room. Pure: no model, no I/O.
 *
 * - A: today's Tatva words for a new picture (seed 073 `image_generate` p1 template) plus the room
 *   class as the member's description. No guide.
 * - B: A plus a structured brief of the room, every fact read from the plan (sizes, wall height,
 *   doors, windows, camera). No guide.
 * - C: B plus the Tatva knowledge context block (AI3-04 seed items for the room type). No guide.
 * - D: multimodal retrieval. Gated on D-VD-01 (pgvector and the embedding provider): skipped and
 *   reported as skipped, never run.
 * - E: A's words plus the guide image (the plan's visible-line drawing).
 * - F: what exists of the full pipeline: B plus C plus E (without D).
 */
export type ArmId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export interface ArmSpec {
  id: ArmId;
  label: string;
  brief: boolean;
  knowledge: boolean;
  guide: boolean;
  /** Set when the arm cannot run; the report shows it as skipped with this reason. */
  skipped?: string;
}

export const ARMS: readonly ArmSpec[] = [
  { id: 'A', label: "Today's prompt, no guide", brief: false, knowledge: false, guide: false },
  { id: 'B', label: 'Structured brief', brief: true, knowledge: false, guide: false },
  { id: 'C', label: 'Brief plus knowledge context', brief: true, knowledge: true, guide: false },
  {
    id: 'D',
    label: 'Multimodal retrieval',
    brief: false,
    knowledge: false,
    guide: false,
    skipped: 'gated on D-VD-01 (pgvector and embedding provider not decided)',
  },
  { id: 'E', label: 'Guide image', brief: false, knowledge: false, guide: true },
  {
    id: 'F',
    label: 'Brief, knowledge and guide (full pipeline without D)',
    brief: true,
    knowledge: true,
    guide: true,
  },
];

/** One benchmark room as the runner needs it: facts from the plan and a drawing at any size. */
export interface GuideRoom {
  id: string;
  room_class: string;
  /** The plan's `RoomType` of the room the camera stands in. */
  room_type: string;
  width_mm: number;
  depth_mm: number;
  wall_height_mm: number;
  doors: number;
  windows: number;
  /** Where the camera stands and looks, in words (from the saved camera). */
  camera_note: string;
  /** The visible-line drawing from the saved camera at a pixel size. */
  draw: (size: { width_px: number; height_px: number }) => LineDrawing;
}

/** Seed 073 `image_generate` p1 template, verbatim: the words a new picture gets today. */
export const TODAY_TEMPLATE =
  'A realistic photograph of an interior in an Indian home, as described. No people, no text, no logos.';

/** Plan room types to the AI3-04 knowledge seed's room types. */
const SEED_ROOM_TYPE: Readonly<Record<string, string>> = {
  living: 'living',
  dining: 'dining',
  kitchen: 'kitchen_modular',
  master_bedroom: 'bedroom_master',
  bedroom: 'bedroom_guest',
  kids_bedroom: 'bedroom_kids',
  bathroom: 'bathroom',
  study: 'study_home_office',
  pooja: 'pooja',
  foyer: 'foyer',
  balcony: 'balcony',
  utility: 'utility',
};

const words = (code: string) => code.replace(/_/g, ' ');
const metres = (mm: number) => (mm / 1000).toFixed(1);

/** The structured brief lines (arm B): only facts the plan states. */
export function briefLines(room: GuideRoom): string[] {
  return [
    `Room: ${words(room.room_type)} (${room.room_class}).`,
    `Floor: about ${metres(room.width_mm)} m by ${metres(room.depth_mm)} m inside; walls ${metres(room.wall_height_mm)} m high.`,
    `Openings: ${room.doors} door${room.doors === 1 ? '' : 's'}, ${room.windows} window${room.windows === 1 ? '' : 's'}.`,
    `Camera: ${room.camera_note}.`,
    'Furnish it as a lived-in Indian home with furniture that suits the room type.',
  ];
}

/** At most this many knowledge items in arm C, so the instruction stays well under 4,000 characters. */
export const ARM_KNOWLEDGE_MAX = 4;

/** The knowledge items for a room type: seed items listing it, styles first, by key. */
export function knowledgeFor(
  roomType: string,
  items: readonly KnowledgeSeedItem[] = KNOWLEDGE_SEED_ITEMS,
): KnowledgeContextItem[] {
  const seedType = SEED_ROOM_TYPE[roomType];
  if (!seedType) return [];
  const order = ['style', 'palette', 'lighting', 'material'];
  return items
    .filter((i) => i.room_types.includes(seedType))
    .sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
    .slice(0, ARM_KNOWLEDGE_MAX)
    .map((i) => ({
      kind: i.kind,
      key: i.key,
      version: 1,
      region: null,
      title: i.title,
      body: i.body,
      basis: i.basis,
    }));
}

/** The arm's words for a room (the guide's own words are added by `guidedRequest`). */
export function armInstruction(arm: ArmSpec, room: GuideRoom): string {
  const lines = [TODAY_TEMPLATE, `The member's description: a ${room.room_class.toLowerCase()}.`];
  if (arm.brief) lines.push(...briefLines(room));
  if (arm.knowledge) {
    const k = knowledgeFor(room.room_type);
    if (k.length > 0) lines.push(knowledgeContextBlock(k));
  }
  return lines.join('\n').slice(0, 3_400);
}
