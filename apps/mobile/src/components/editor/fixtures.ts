import type { BoardCanvasView, BoardItem } from '@tatva/contracts';
import type { CanvasDoc, ItemPlacement, LabelPlacement } from '@tatva/core';
import { tokens } from '@tatva/tokens';

/**
 * Sample board for the editor gallery and tests (prompt 62.1 MAIN CONTENT, example content). Ideas,
 * notes and colours are what boards hold today; the AI design uses the kind A9 will write, so the
 * AITag rules are proved now. No real person's data: names are the prompt's examples.
 */
const BOARD = '00000000-0000-4000-8000-0000000000b0';
const at = '2026-10-05T09:00:00.000Z';

const base = {
  board_id: BOARD,
  state: 'ok' as const,
  note_text: null,
  swatch: null,
  created_at: at,
  is_sample: false,
};

export const IDEA: BoardItem = {
  ...base,
  id: '00000000-0000-4000-8000-0000000000a1',
  kind: 'idea',
  sort_order: 0,
  idea: {
    portfolio_image_id: '00000000-0000-4000-8000-0000000000c1',
    project_id: '00000000-0000-4000-8000-0000000000d1',
    professional: {
      id: '00000000-0000-4000-8000-0000000000e1',
      slug: 'sethi-design-studio',
      display_name: 'Ananya Sethi',
    },
    image: {
      file_id: '00000000-0000-4000-8000-0000000000f1',
      url: 'https://example.invalid/idea.jpg',
      width: 1600,
      height: 1200,
      alt: 'Living room with a teak swing',
    },
  },
  snapshot: {
    title: 'Living room, DLF Phase 2',
    professional_name: 'Ananya Sethi',
    placeholder_hash: null,
    w: 1600,
    h: 1200,
  },
};

export const AI: BoardItem = {
  ...base,
  id: '00000000-0000-4000-8000-0000000000a2',
  kind: 'ai_design',
  sort_order: 1,
  idea: {
    portfolio_image_id: '00000000-0000-4000-8000-0000000000c2',
    project_id: '00000000-0000-4000-8000-0000000000d2',
    professional: {
      id: '00000000-0000-4000-8000-0000000000e1',
      slug: 'sethi-design-studio',
      display_name: 'Ananya Sethi',
    },
    image: {
      file_id: '00000000-0000-4000-8000-0000000000f2',
      url: 'https://example.invalid/ai.jpg',
      width: 1200,
      height: 1200,
      alt: 'Warm minimal concept',
    },
  },
  snapshot: {
    title: 'Warm minimal concept',
    professional_name: null,
    placeholder_hash: null,
    w: 1200,
    h: 1200,
  },
};

export const NOTE: BoardItem = {
  ...base,
  id: '00000000-0000-4000-8000-0000000000a3',
  kind: 'note',
  sort_order: 2,
  idea: null,
  note_text: "Keep the teak swing from my mother's house. It has to stay near the window.",
  snapshot: { title: null, professional_name: null, placeholder_hash: null, w: null, h: null },
};

export const COLOUR: BoardItem = {
  ...base,
  id: '00000000-0000-4000-8000-0000000000a4',
  kind: 'colour_swatch',
  sort_order: 3,
  idea: null,
  swatch: { hex: tokens.color['chalk-3'].toLowerCase(), name: 'Limewash sand' },
  snapshot: { title: null, professional_name: null, placeholder_hash: null, w: null, h: null },
};

export const GONE: BoardItem = {
  ...IDEA,
  id: '00000000-0000-4000-8000-0000000000a5',
  state: 'unavailable',
  idea: null,
  snapshot: {
    title: 'Cane lounge chair',
    professional_name: null,
    placeholder_hash: null,
    w: 4,
    h: 3,
  },
};

export const ITEMS = [IDEA, AI, NOTE, COLOUR];

const place = (
  id: string,
  item: BoardItem,
  x: number,
  y: number,
  w: number,
  h: number,
): ItemPlacement => ({
  id,
  kind: 'item',
  item_id: item.id,
  x,
  y,
  w,
  h,
  crop: null,
  keep_proportions: item.kind === 'idea' || item.kind === 'ai_design',
  caption: true,
});

export const LABEL: LabelPlacement = {
  id: 'p_label00001',
  kind: 'label',
  text: 'Living room, Sector 56',
  font: 'spectral',
  size: 'title',
  colour: 'ink',
  align: 'left',
  x: 40,
  y: 760,
  w: 420,
  h: 42,
  caption: false,
};

export const PLACED = {
  idea: place('p_idea000001', IDEA, 24, 24, 320, 240),
  ai: place('p_ai00000001', AI, 360, 24, 200, 200),
  note: place('p_note000001', NOTE, 24, 300, 260, 150),
  colour: place('p_colour0001', COLOUR, 320, 300, 120, 120),
};

export const SAMPLE_DOC: CanvasDoc = {
  orientation: 'portrait',
  background: 'ivory',
  placements: [PLACED.idea, PLACED.ai, PLACED.note, PLACED.colour, LABEL],
};

export const itemMap = (items: BoardItem[] = ITEMS) => new Map(items.map((i) => [i.id, i]));

export function sampleView(
  overrides: Partial<BoardCanvasView> = {},
  doc: CanvasDoc = SAMPLE_DOC,
): BoardCanvasView {
  return {
    canvas: {
      board_id: BOARD,
      version: 3,
      orientation: doc.orientation,
      background: doc.background,
      placements: doc.placements,
      updated_at: '2026-10-05T13:10:00.000Z',
    },
    board_name: 'Living room, Sector 56',
    items: ITEMS,
    limits: { placements: 60, large_at: 30, undo_steps: 50 },
    export_enabled: true,
    read_only: false,
    dropped: 0,
    ...overrides,
  };
}

export const SAMPLE_BOARD_ID = BOARD;
