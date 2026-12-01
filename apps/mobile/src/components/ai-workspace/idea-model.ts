import {
  CONCEPT_CATEGORIES,
  CONCEPT_SUBJECTS,
  ConceptCategory,
  ImageConceptBody,
  type AiImageRun,
} from '@tatva/contracts';

/**
 * AI3-07 "Start from an idea" on the phone: the words and the pure helpers (the web has the same in
 * `apps/web/src/components/ai-workspace/idea-model.ts`; keep them in step).
 */
export const IDEA_COPY = {
  entryTitle: 'Start from an idea',
  entryBody:
    'No photo needed. Describe a piece of furniture, a ceiling, a wall or a facade and Tatva AI pictures it.',
  title: 'Start from an idea',
  lede: 'Pick what to picture and describe it in a few words. Tatva AI makes pictures to explore a look; sizes and safety are not checked.',
  category: 'What to picture',
  subject: 'Which one',
  style: 'Style (optional)',
  stylePlaceholder: 'For example: warm modern, Chettinad, minimal',
  materials: 'Materials (optional, separated by commas)',
  colours: 'Colours (optional, separated by commas)',
  notes: 'Anything else (optional)',
  count: 'How many pictures',
  start: 'Make pictures',
  offline: 'You are offline. Connect to start.',
  working: 'Tatva AI is making your pictures. This screen checks every few seconds.',
  stalled: 'This is taking longer than usual. You can leave and come back.',
  done: 'Your pictures are ready.',
  failed: 'These pictures could not be made. Try again, or change the words.',
  cancelled: 'This was stopped.',
  notFound: 'We could not find these pictures.',
  lost: 'We could not check on these pictures. Check your connection and open this screen again.',
  madeWith: 'Made with Tatva AI',
  another: 'Start another idea',
  pictureLabel: (n: number, subject: string) => `Tatva AI concept ${n}: ${subject}`,
  imageFailed: 'This picture did not load.',
  imageRetry: 'Try again',
} as const;

export const CATEGORY_WORDS: Readonly<Record<ConceptCategory, { title: string; sub: string }>> = {
  furniture: { title: 'Furniture', sub: 'A sofa, bed, wardrobe, unit or table' },
  ceiling: { title: 'Ceiling', sub: 'A ceiling design for a room' },
  wall: { title: 'Wall', sub: 'A feature wall, TV wall or panelling' },
  exterior: { title: 'Exterior', sub: 'A front facade for a house or building' },
};

export const SUBJECT_WORDS: Readonly<Record<string, string>> = {
  sofa: 'Sofa',
  bed: 'Bed',
  wardrobe: 'Wardrobe',
  dining_table: 'Dining table',
  chair: 'Chair',
  tv_unit: 'TV unit',
  study_desk: 'Study desk',
  bookshelf: 'Bookshelf',
  coffee_table: 'Coffee table',
  shoe_rack: 'Shoe rack',
  pooja_unit: 'Pooja unit',
  living_room: 'Living room',
  bedroom: 'Bedroom',
  kitchen: 'Kitchen',
  dining: 'Dining area',
  kids_room: 'Kids room',
  pooja_room: 'Pooja room',
  feature_wall: 'Feature wall',
  tv_wall: 'TV wall',
  bed_back_wall: 'Wall behind the bed',
  entrance_wall: 'Entrance wall',
  pooja_wall: 'Pooja wall',
  independent_house: 'Independent house',
  villa: 'Villa',
  row_house: 'Row house',
  apartment_block: 'Apartment block',
  shop_front: 'Shop front',
  other: 'Something else',
};

export const CATEGORY_ASPECT: Readonly<Record<ConceptCategory, '1:1' | '4:3'>> = {
  furniture: '1:1',
  ceiling: '4:3',
  wall: '4:3',
  exterior: '4:3',
};

export function categoryOf(raw: string | null | undefined): ConceptCategory {
  const p = ConceptCategory.safeParse(raw);
  return p.success ? p.data : CONCEPT_CATEGORIES[0];
}

export interface IdeaDraft {
  category: ConceptCategory;
  subject: string;
  style: string;
  materials: string;
  colours: string;
  notes: string;
  count: number;
}

export const emptyDraft = (category: ConceptCategory): IdeaDraft => ({
  category,
  subject: CONCEPT_SUBJECTS[category][0]!,
  style: '',
  materials: '',
  colours: '',
  notes: '',
  count: 2,
});

const list = (s: string) =>
  s
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean)
    .slice(0, 5)
    .map((v) => v.slice(0, 40));

/** The request body from the form, or null when it does not pass the contract. */
export function bodyFromDraft(d: IdeaDraft): ImageConceptBody | null {
  const materials = list(d.materials);
  const colours = list(d.colours);
  const parsed = ImageConceptBody.safeParse({
    brief: {
      category: d.category,
      subject: d.subject,
      ...(d.style.trim() ? { style: d.style.trim().slice(0, 60) } : {}),
      ...(materials.length ? { materials } : {}),
      ...(colours.length ? { colours } : {}),
      ...(d.notes.trim() ? { notes: d.notes.trim().slice(0, 500) } : {}),
    },
    count: d.count,
    aspect: CATEGORY_ASPECT[d.category],
  });
  return parsed.success ? parsed.data : null;
}

export type IdeaRunState = 'working' | 'done' | 'failed' | 'cancelled';

/** `partial` is a run still making its later pictures (the worker sets `done` at the end). */
export function runState(run: AiImageRun): IdeaRunState {
  if (run.status === 'queued' || run.status === 'running' || run.status === 'partial')
    return 'working';
  if (run.status === 'done') return 'done';
  if (run.status === 'cancelled') return 'cancelled';
  return 'failed';
}
