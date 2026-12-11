import { createHash } from 'node:crypto';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageGenerateRequest,
  type UpscaleRequest,
  type ImageResult,
  type ProviderFeatures,
  type ProviderSafety,
  type SegmentMask,
  type SegmentRequest,
  type SegmentResult,
  type StructuredRequest,
  type StructuredResult,
  deriveRoomFindings,
  type RoomReadingV3,
} from '@tatva/contracts';
import { FAKE_ASSISTANT_DEFAULT, fakeAssistantStep } from './fake-assistant';
import { fakeFurnitureSpec } from './fake-furniture';
import { fakePartModelStep } from './fake-part';
import {
  WORKSPACE_TURN_MEMBER_END,
  fakeProjectChatStep,
  fakeWorkspaceTurn,
} from './fake-workspace';
import {
  fakePlanBriefDraft,
  fakePlanEditStep,
  fakePlanExplanation,
  fakePlanRenderConcepts,
  planRuleIdsFromText,
  planTemplateFromText,
} from './fake-plan';
import { fakeClientUpdate, fakeProBrief, fakeQuotation } from './fake-pro';
import { intakeFixture } from './intake-fixtures';
import { decodePng, encodePng, solidPng } from './png';

/**
 * The deterministic fake adapter (prompt 09 T05). The only adapter in MB-8 (OD-02 and OD-03 unsigned,
 * D-MB8-01). Outputs are keyed by the request's inputs, so the same request gives the same output.
 * `req.test` injects failures and latency; real adapters ignore it. A request carrying `tools` is
 * refused: the port has no function-calling surface (21/10 section 18).
 */

export const FAKE_SAFETY: ProviderSafety = {
  baseUrls: [],
  followRedirects: false,
  maxResponseBytes: 256 * 1024,
  timeoutMs: 5000,
  allowLoopbackHttp: false,
  redaction: 'ids_tokens_cost_latency_only',
};

/** Fixed outputs per capability (structured capabilities). Clean of prices, measurements and rankings. */
export const FAKE_OUTPUTS: Record<string, Record<string, unknown>> = {
  // ARD 12: the eval judge (`room_check` j1), a fixed middle score (local and test only).
  room_check: {
    reference_adherence: null,
    instruction_following: 3,
    still_my_room: 3,
    realism: 3,
    failures: [],
    notes: 'Fake judge: fixed scores for the pipeline test.',
  },
  // `RoomAnalysis` (TB-2, D-TB-13); slugs are from the seed 007 vocabulary and the draft styles.
  room_analysis: {
    room_type: 'living',
    room_type_confidence: 'high',
    visible_furniture: ['sofa', 'coffee-table', 'tv-unit'],
    palette: ['#e8e1d5', '#7d5d2e', '#4a453e'],
    current_style: ['warm-modern'],
    lighting: ['natural-light'],
    notes: ['Natural light from one side'],
    refusal: null,
    warnings: [],
    contains_text: false,
    contains_document: false,
    flags: { injection_suspected: false },
  },
  // `DesignBrief` (TB-3, D-TB-24): no budget section; `timeline` is replaced by the hook check with
  // the person's answer, so the fake writes "Not stated" (the default when the step is skipped).
  design_brief: {
    sections: {
      summary: 'A warmer, calmer living room that keeps the sofa and the flooring.',
      room_today: 'Off-white walls, beige tiles and dark wood furniture, with light from one side.',
      direction: 'Warm modern: oak, linen and plaster, with soft, warm lighting.',
      must_keep: 'The sofa and the flooring.',
      needs: 'More storage and a corner to work from home.',
      timeline: 'Not stated',
      questions_for_professional: [
        'Can the television wall take panelling?',
        'What would you change about the lighting?',
      ],
    },
    flags: { injection_suspected: false },
  },
  // `Moodboard` (TB-3, D-TB-26): words and colour values only; slugs from the seed 007 vocabulary.
  moodboard: {
    colours: [
      { hex: '#efe8dc', name: 'Lime wash' },
      { hex: '#c8a27a', name: 'Oak' },
      { hex: '#7d5d2e', name: 'Teak' },
      { hex: '#3f4a3c', name: 'Deep green' },
    ],
    materials: ['oak', 'cane', 'brass'],
    furniture_direction: ['sofa', 'armchair', 'coffee-table'],
    one_line: 'Warm wood, woven cane and one deep green.',
    flags: { injection_suspected: false },
  },
  // `AssistantStep` (TB-9, D-TB-78): what the keyword reader answers when it hears nothing it knows.
  // The reader itself (`fakeAssistantStep`) answers every design_assistant request.
  design_assistant: FAKE_ASSISTANT_DEFAULT,
};

const failures = new Map<string, number>();

function key(req: { capability: string } & Record<string, unknown>): string {
  const images = (req.images ?? (req.image ? [req.image] : [])) as { sha256: string }[];
  return createHash('sha256')
    .update(
      JSON.stringify({
        c: req.capability,
        i: images.map((i) => i.sha256),
        u: req.user_text ?? req.instruction ?? req.labels,
      }),
    )
    .digest('hex');
}

async function inject(req: StructuredRequest | ImageEditRequest | SegmentRequest): Promise<void> {
  if ('tools' in (req as object)) throw new AiProviderError('refused', 'tools_not_allowed');
  const t = req.test;
  if (t?.latency_ms) await new Promise((r) => setTimeout(r, t.latency_ms));
  if (!t?.fail) return;
  const k = `${req.capability}:${t.fail}:${key(req)}`;
  const seen = failures.get(k) ?? 0;
  if (t.fail_times !== undefined && seen >= t.fail_times) return;
  failures.set(k, seen + 1);
  const kind = {
    '429': 'rate_limited',
    '5xx': 'unavailable',
    timeout: 'timeout',
    policy: 'policy',
    malformed: 'malformed',
    oversize: 'oversize',
    bad_request: 'bad_request',
    input_rejected: 'input_rejected',
  } as const;
  throw new AiProviderError(kind[t.fail], `fake_${t.fail}`);
}

/** Clears the per-process failure counters (tests). */
export function resetFakeFailures(): void {
  failures.clear();
}

/**
 * EC-008 `RoomFindingDetails` for the fixed reading: slugs from the seed 007 vocabulary, a confidence
 * word per item, no measurement. Local and test only (D-EC-02).
 */
export const FAKE_ROOM_DETAILS = {
  walls_visible: 'two',
  openings: [
    { kind: 'window', confidence: 'high' },
    { kind: 'door', confidence: 'medium' },
  ],
  materials: [
    { surface: 'floor', material: 'marble', confidence: 'medium' },
    { surface: 'furniture', material: 'teak', confidence: 'low' },
  ],
  furniture: [
    { slug: 'sofa', confidence: 'high' },
    { slug: 'coffee-table', confidence: 'high' },
    { slug: 'tv-unit', confidence: 'medium' },
  ],
  lighting: [{ slug: 'natural-light', confidence: 'high' }],
};

const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });

/**
 * ARD 05 `RoomReadingV3` for the `ok.png` intake fixture (and any other clean photo): a living room
 * seen at eye level from a corner, two windows on the left, one door on the right, a sofa, coffee
 * table and TV unit with boxes, daylight from the left. Words, normalised boxes and confidence bands
 * only; nothing is a measurement and the reserved slots stay null. Local and test only (D-ARD-09).
 */
export const FAKE_ROOM_V3: RoomReadingV3 = {
  room_type_guess: 'living',
  space_impression: 'medium',
  walls: [
    {
      side: 'left',
      visible: 'full',
      finish: 'paint',
      colour: '#e8e1d5',
      confidence: conf('high', 0.9),
    },
    {
      side: 'back',
      visible: 'full',
      finish: 'paint',
      colour: '#e8e1d5',
      confidence: conf('high', 0.85),
    },
    {
      side: 'right',
      visible: 'partial',
      finish: null,
      colour: null,
      confidence: conf('medium', 0.55),
    },
  ],
  windows: [
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'left',
      box: [0.02, 0.18, 0.2, 0.62],
      covering: 'curtain',
      confidence: conf('high', 0.88),
    },
    {
      kind: 'window',
      wall: 'left',
      horizontal: 'centre',
      box: [0.24, 0.2, 0.38, 0.58],
      covering: null,
      confidence: conf('high', 0.8),
    },
  ],
  doors: [
    {
      kind: 'door',
      wall: 'right',
      horizontal: 'right',
      box: [0.82, 0.12, 0.98, 0.9],
      covering: null,
      confidence: conf('medium', 0.6),
    },
  ],
  ceiling: {
    type: 'flat',
    finish: 'paint',
    fixtures: ['ceiling-light'],
    confidence: conf('medium', 0.5),
  },
  floor: {
    material: 'vitrified-tile',
    finish: 'polished',
    pattern: null,
    confidence: conf('high', 0.78),
  },
  features: [
    {
      slug: 'ceiling_fan',
      wall: 'unclear',
      box: [0.42, 0.0, 0.6, 0.08],
      confidence: conf('medium', 0.45),
    },
  ],
  furniture: [
    {
      category: 'sofa',
      material: 'fabric',
      condition: 'good',
      box: [0.3, 0.5, 0.72, 0.85],
      confidence: conf('high', 0.92),
    },
    {
      category: 'coffee-table',
      material: 'teak',
      condition: 'good',
      box: [0.42, 0.7, 0.62, 0.86],
      confidence: conf('high', 0.84),
    },
    {
      category: 'tv-unit',
      material: 'laminate',
      condition: 'unclear',
      box: [0.62, 0.45, 0.8, 0.7],
      confidence: conf('medium', 0.62),
    },
  ],
  materials: [
    { surface: 'floor', material: 'vitrified-tile', confidence: conf('high', 0.78) },
    { surface: 'wall', material: 'paint', confidence: conf('high', 0.8) },
    { surface: 'furniture', material: 'teak', confidence: conf('low', 0.3) },
  ],
  lighting: {
    sources: [
      { kind: 'window', box: [0.02, 0.18, 0.2, 0.62] },
      { kind: 'window', box: [0.24, 0.2, 0.38, 0.58] },
      { kind: 'ceiling_light', box: null },
    ],
    natural_light_direction: 'from_left',
    time_of_day_guess: 'day',
    confidence: conf('high', 0.8),
  },
  camera: {
    height: 'eye_level',
    lens: 'wide',
    position: 'corner',
    horizon_y: 0.46,
    confidence: conf('medium', 0.6),
  },
  occlusions: [{ what: 'sofa', hides: 'floor', box: [0.3, 0.5, 0.72, 0.85] }],
  relationships: [
    { subject: 'coffee-table', relation: 'in_front_of', object: 'sofa' },
    { subject: 'tv-unit', relation: 'facing', object: 'sofa' },
  ],
  field_confidence: {
    room_type: conf('high', 0.9),
    walls: conf('high', 0.8),
    openings: conf('high', 0.75),
    ceiling: conf('medium', 0.5),
    floor: conf('high', 0.78),
    furniture: conf('high', 0.85),
    lighting: conf('high', 0.8),
    camera: conf('medium', 0.6),
  },
  uncertainty_notes: ['The right wall is only partly in view.'],
  extensions: { segmentation: null, depth: null },
};

/** The v3 reading for a refused photo: empty lists, every area `low`. */
export const FAKE_ROOM_V3_EMPTY: RoomReadingV3 = {
  room_type_guess: null,
  space_impression: 'unclear',
  walls: [],
  windows: [],
  doors: [],
  ceiling: { type: 'unclear', finish: null, fixtures: [], confidence: conf('low', 0.1) },
  floor: { material: null, finish: 'unclear', pattern: null, confidence: conf('low', 0.1) },
  features: [],
  furniture: [],
  materials: [],
  lighting: {
    sources: [],
    natural_light_direction: 'none_visible',
    time_of_day_guess: 'unclear',
    confidence: conf('low', 0.1),
  },
  camera: {
    height: 'eye_level',
    lens: 'normal',
    position: 'unclear',
    horizon_y: null,
    confidence: conf('low', 0.1),
  },
  occlusions: [],
  relationships: [],
  field_confidence: {
    room_type: conf('low', 0.1),
    walls: conf('low', 0.1),
    openings: conf('low', 0.1),
    ceiling: conf('low', 0.1),
    floor: conf('low', 0.1),
    furniture: conf('low', 0.1),
    lighting: conf('low', 0.1),
    camera: conf('low', 0.1),
  },
  uncertainty_notes: [],
  extensions: { segmentation: null, depth: null },
};

/** A photo with a soft warning (too dark, blurred, too close): the same reading, every `high` now `medium`. */
function softened(v3: RoomReadingV3): RoomReadingV3 {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (o.level === 'high' && typeof o.score === 'number')
        return { level: 'medium', score: 0.55 };
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(v3) as RoomReadingV3;
}

/** Room analysis for an intake fixture photo: its refusal or warning, otherwise the fixed output. */
function roomAnalysis(req: StructuredRequest): Record<string, unknown> {
  const fixture = req.images[0] ? intakeFixture(req.images[0].sha256) : undefined;
  // EC-008: the p2 schema (or no active prompt, as in tests) takes `details`; a p1 schema does not.
  // ARD 05: a p3 schema (with `v3` in its properties) also takes `v3`, and `details` derive from it.
  const props = (req.schema as { properties?: Record<string, unknown> }).properties;
  const wantsDetails = !props || 'details' in props;
  const wantsV3 = !!props && 'v3' in props;
  const v3 = fixture?.refusal
    ? FAKE_ROOM_V3_EMPTY
    : fixture && fixture.warnings.length > 0
      ? softened(FAKE_ROOM_V3)
      : FAKE_ROOM_V3;
  const details = wantsV3
    ? deriveRoomFindings(v3)
    : fixture?.refusal
      ? { walls_visible: 'unclear', openings: [], materials: [], furniture: [], lighting: [] }
      : FAKE_ROOM_DETAILS;
  const base = {
    ...FAKE_OUTPUTS.room_analysis!,
    ...(wantsDetails ? { details } : {}),
    ...(wantsV3 ? { v3 } : {}),
  };
  if (!fixture) return base;
  return {
    ...base,
    ...(fixture.refusal
      ? { room_type: null, room_type_confidence: 'low', visible_furniture: [], notes: [] }
      : {}),
    refusal: fixture.refusal,
    warnings: fixture.warnings,
    contains_document: fixture.refusal === 'document',
    contains_text: fixture.refusal === 'document',
  };
}

/** Replacements the fake offers for a moodboard swap (TB-3, D-TB-27), in order. */
export const FAKE_MOODBOARD_ALTERNATES = {
  colour: [
    { hex: '#d9c7a8', name: 'Sand' },
    { hex: '#a65f3e', name: 'Terracotta' },
    { hex: '#8a9a7b', name: 'Sage' },
    { hex: '#2e3b4e', name: 'Ink blue' },
  ],
  material: ['teak', 'terracotta', 'marble', 'walnut'],
  furniture: ['bench', 'side-table', 'bookshelf', 'console'],
} as const;

/**
 * A moodboard swap on the fake: the user text carries `Current moodboard: {json}` and
 * `Swap: <facet> <index>`; the fake returns the current board with that one item replaced by the first
 * alternate not already on it. Anything else gets the fixed output.
 */
function moodboard(req: StructuredRequest): Record<string, unknown> | undefined {
  const swap = /^Swap: (colour|material|furniture) (\d)$/m.exec(req.user_text);
  const current = /^Current moodboard: (\{.*\})$/m.exec(req.user_text);
  if (!swap || !current) return undefined;
  let board: Record<string, unknown>;
  try {
    board = JSON.parse(current[1]!) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  const facet = swap[1] as keyof typeof FAKE_MOODBOARD_ALTERNATES;
  const index = Number(swap[2]);
  const key =
    facet === 'colour' ? 'colours' : facet === 'material' ? 'materials' : 'furniture_direction';
  const list = Array.isArray(board[key]) ? [...(board[key] as unknown[])] : [];
  if (index >= list.length) return board;
  const seen = new Set(list.map((v) => JSON.stringify(v)));
  const next = FAKE_MOODBOARD_ALTERNATES[facet].find((v) => !seen.has(JSON.stringify(v)));
  if (next !== undefined) list[index] = next;
  return { ...board, [key]: list };
}

/**
 * ARD 08: a deterministic reading per picture, keyed by its sha256. Intake fixtures: `ok.png` reads as
 * a warm palette with teak and cane; `person.png`, `document.png` and `not-a-room.png` are refused.
 * Any other picture gets a palette and words picked from its sha256, so tests reach every state
 * without a key. Items follow the pictures in order (the worker copies the file ids by position).
 */
export function fakeReferenceAnalysis(req: StructuredRequest): Record<string, unknown> {
  const items = req.images.map((img) => {
    const fixture = intakeFixture(img.sha256);
    const refusal =
      fixture?.refusal === 'person'
        ? 'person'
        : fixture?.refusal === 'document'
          ? 'document'
          : fixture?.refusal === 'not_a_room'
            ? 'not_an_interior'
            : null;
    const h = createHash('sha256').update(`ref:${img.sha256}`).digest();
    const hex = (i: number) =>
      `#${[h[i]!, h[i + 1]!, h[i + 2]!].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    const warm = fixture?.name === 'ok';
    const MATERIALS = ['teak', 'cane', 'linen', 'brass', 'terracotta', 'marble', 'oak', 'jute'];
    const FURNITURE = ['sofa', 'armchair', 'coffee-table', 'side-table', 'console', 'bench'];
    const STYLES = ['japandi', 'modern-indian', 'scandinavian', 'minimal', 'biophilic'];
    const pick = <T>(xs: readonly T[], i: number) => xs[h[i]! % xs.length]!;
    const analysis = {
      palette: warm ? ['#c8a27a', '#8b5a2b', '#efe6d8'] : [hex(0), hex(3), hex(6)],
      materials: refusal
        ? []
        : warm
          ? ['teak', 'cane']
          : [...new Set([pick(MATERIALS, 9), pick(MATERIALS, 10)])],
      furniture: refusal ? [] : warm ? ['sofa', 'coffee-table'] : [pick(FURNITURE, 11)],
      lighting: refusal ? [] : ['warm-lamps'],
      style_words: refusal ? [] : warm ? ['warm', 'natural'] : ['calm'],
      style_match: refusal ? null : warm ? 'modern-indian' : pick(STYLES, 12),
      composition: { view: 'wide', height: 'eye_level' },
      mood: refusal ? [] : ['cosy'],
      contains_people: refusal === 'person',
      contains_text: refusal === 'document',
      contains_logo_or_brand: false,
      refusal,
      notes: [],
      flags: { injection_suspected: false },
    };
    return { file_id: img.file_id, analysis };
  });
  return { items };
}

function structured(req: StructuredRequest, started: number): StructuredResult {
  const output = (req.user_text.includes('[[fake:output]]')
    ? safeParse(req.user_text)
    : undefined) ??
    (req.capability === 'room_analysis' ? roomAnalysis(req) : undefined) ??
    (req.capability === 'reference_analysis' ? fakeReferenceAnalysis(req) : undefined) ??
    (req.capability === 'moodboard' ? moodboard(req) : undefined) ??
    (req.capability === 'design_assistant' ? fakeAssistantStep(req.user_text) : undefined) ??
    // ARD 10: the workspace chat planner.
    // AI3-06: the t3 planner answers a ProjectChatStep (engine tools, cited figures).
    (req.capability === 'design_turn'
      ? req.prompt_version === 't3'
        ? fakeProjectChatStep(req.user_text)
        : fakeWorkspaceTurn(req.user_text)
      : undefined) ??
    (req.capability === 'pro_brief' ? fakeProBrief(req.user_text) : undefined) ??
    (req.capability === 'boq_draft' ? fakeQuotation(req.user_text) : undefined) ??
    (req.capability === 'client_update' ? fakeClientUpdate(req.user_text) : undefined) ??
    // DS-042 (D-DS-203): the Studio capabilities, keyed by the text only.
    (req.capability === 'plan_brief' ? fakePlanBriefDraft(req.user_text) : undefined) ??
    (req.capability === 'plan_edit' ? fakePlanEditStep(req.user_text) : undefined) ??
    (req.capability === 'plan_explain'
      ? fakePlanExplanation(planRuleIdsFromText(req.user_text), planTemplateFromText(req.user_text))
      : undefined) ??
    // SI-008: rewords nothing; echoes each engine explanation it was given, so it always passes the hook.
    (req.capability === 'spatial_explain' ? fakeSpatialExplanation(req.user_text) : undefined) ??
    // AI3-09: the furniture spec, from the lines the API writes.
    (req.capability === 'furniture_spec' ? fakeFurnitureSpec(req.user_text) : undefined) ??
    // AHS-P02.7: one part proposal step, from the lines the API writes and the quoted message.
    (req.capability === 'part_model' ? fakePartModelStep(req.user_text) : undefined) ??
    // Scenario 2 W2.02: the board brief (design_brief, prompt `board-1`), from the listed items.
    (req.capability === 'design_brief' && req.prompt_version === 'board-1'
      ? fakeBoardBrief(req.user_text)
      : undefined) ??
    // ARD 06: the design brief (`p1`) and the Improve rewrite (`a1`).
    (req.capability === 'design_spec'
      ? req.prompt_version === 'a1'
        ? fakePromptAssist(req.user_text)
        : fakeDesignSpec(req.user_text, req.prompt_version)
      : undefined) ??
    FAKE_OUTPUTS[req.capability] ?? { text: 'ok' };
  return {
    output,
    usage: {
      tokens_in:
        Math.ceil((req.system.length + req.user_text.length) / 4) + req.images.length * 258,
      tokens_out: 120,
      images_out: 0,
    },
    provider: 'fake',
    model_id: req.model_id,
    region: 'local',
    latency_ms: Date.now() - started,
  };
}

/**
 * SI-008: the fake `spatial_explain` answer. The request lists one line per finding as
 * `Finding <id>: <engine explanation>`; the fake answers that text for each id, unchanged.
 */
export function fakeSpatialExplanation(userText: string): Record<string, unknown> {
  const explanations = [...userText.matchAll(/^Finding ([a-z0-9_-]{1,60}): (.+)$/gim)]
    .slice(0, 10)
    .map((m) => ({ finding_id: m[1]!, text: m[2]!.trim().slice(0, 400) }));
  return { explanations, flags: { injection_suspected: false } };
}

const FAKE_DIRECTIONS = [
  {
    label: 'Warm Teak',
    palette: ['#efe8dc', '#c8a27a', '#7d5d2e', '#3f4a3c'],
    materials: ['teak', 'cane', 'linen'],
    furniture_language: ['low wooden seating with cane panels'],
    lighting: ['warm table lamps'],
    why: ['Warm wood and cane suit a room with daylight from one side.'],
  },
  {
    label: 'Calm Stone',
    palette: ['#e6e9ea', '#9aa5a8', '#3c4a4f'],
    materials: ['stone', 'oak', 'wool'],
    furniture_language: ['slim frames and soft upholstery'],
    lighting: ['cool daylight with one floor lamp'],
    why: ['Pale stone and grey keep the room bright and quiet.'],
  },
  {
    label: 'Jaipur Colour',
    palette: ['#f3e3c3', '#c0392b', '#1f6f78', '#e0a526'],
    materials: ['brass', 'block-print-cotton', 'sheesham'],
    furniture_language: ['carved wood with bright cushions'],
    lighting: ['brass pendants'],
    why: ['Bold colours and brass bring a festive Indian feel.'],
  },
  {
    label: 'Soft Minimal',
    palette: ['#ffffff', '#d9d4cc', '#8c8579'],
    materials: ['plaster', 'ash', 'cotton'],
    furniture_language: ['few pieces with clean lines'],
    lighting: ['hidden cove light'],
    why: ['Fewer pieces make the room feel larger and calmer.'],
  },
];

/**
 * ARD 06: the fake design brief. It reads `Concepts: <n>` from the request (2 to 4) and answers that
 * many distinct directions; clean of measurements, money, brands and people.
 */
export function fakeDesignSpec(userText: string, promptVersion = 'p1'): Record<string, unknown> {
  const n = Math.min(4, Math.max(2, Number(/Concepts:\s*(\d)/.exec(userText)?.[1] ?? 3)));
  // ARD 07: p2 answers cited why lines and follows the candidate or chosen styles it was given.
  const slugs = [...userText.matchAll(/^- ([a-z0-9-]+): /gm)].map((m) => m[1]!);
  const chosen = /Chosen style/.test(userText);
  return {
    concepts: FAKE_DIRECTIONS.slice(0, n).map((d, i) => {
      const slug = chosen ? (slugs[0] ?? null) : (slugs[i] ?? null);
      if (promptVersion === 'p1') return { index: i + 1, style_slug: null, ...d };
      const [m0, m1] = d.materials;
      return {
        index: i + 1,
        ...d,
        style_slug: slug,
        why: [
          {
            text: `${m0![0]!.toUpperCase()}${m0!.slice(1).replace(/-/g, ' ')} and ${m1!.replace(/-/g, ' ')} set the mood of this direction.`,
            cites: ['direction.materials'],
          },
          // Deliberately ungrounded (cites a palette entry that does not exist): grounding removes it.
          { text: d.why[0]!, cites: ['direction.palette[9]'] },
        ],
      };
    }),
    explanation_summary: 'Different directions for the same room, from your choices.',
    flags: { injection_suspected: false },
  };
}

/** ARD 06: the fake Improve rewrite of the words after `Words:`; deterministic. */
export function fakePromptAssist(userText: string): Record<string, unknown> {
  const words = (/Words:\s*([\s\S]*)$/.exec(userText)?.[1] ?? '').trim();
  const body = words.replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  return {
    prompt: `A calm, well lit room: ${body}. Keep it practical for daily family life.`.slice(
      0,
      1000,
    ),
    flags: { injection_suspected: false },
  };
}

/** Test hook: `[[fake:output]]{...json...}` in the user text makes the fake return that JSON (eval harness). */
function safeParse(text: string): unknown {
  let raw = text.split('[[fake:output]]')[1];
  if (raw === undefined) return undefined;
  // Scenario 2 W2.02: a plant inside quoted text (a board note) ends at `[[/fake]]`.
  if (raw.includes('[[/fake]]')) raw = raw.split('[[/fake]]')[0]!;
  // ARD 10: the workspace chat quotes the member's words between markers; the plant ends at the end marker.
  if (raw.endsWith(WORKSPACE_TURN_MEMBER_END))
    raw = raw.slice(0, -WORKSPACE_TURN_MEMBER_END.length);
  try {
    return JSON.parse(raw);
  } catch {
    return 'not json';
  }
}

/**
 * ARD 03B: the fixed "leak" colour the fake paints outside a mask. P09 tests prove the composite
 * restores the outside by checking that no pixel of this colour survives.
 */
export const FAKE_LEAK_RGB: readonly [number, number, number] = [255, 0, 255];

/**
 * ARD 03B (D-ARD-08): the fake does everything, exactly (local and test only, D-EC-02).
 */
export const FAKE_FEATURES: ProviderFeatures = {
  ops: ['analyseImage', 'generateText', 'editImage', 'segment', 'generateImage'],
  mask: 'exact',
  seed: true,
  max_refs: 7,
  aspects: ['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16'],
  max_long_edge: 2048,
  n_per_call: 4,
  trains_on_inputs: false,
  terms_source: 'none: deterministic local adapter, no provider (local and test only)',
  terms_read: '2026-11-23',
  options: ['quality', 'input_fidelity', 'moderation'],
};

/** Reads a signed input link (tests pass an in-memory reader). */
export type FakeInputReader = (url: string) => Promise<Uint8Array>;

/** A colour derived from the request and seed, never equal to the leak colour. */
function conceptColour(digest: Buffer, i: number): [number, number, number] {
  const c: [number, number, number] = [
    digest[i % 32]!,
    digest[(i + 7) % 32]!,
    digest[(i + 13) % 32]!,
  ];
  if (c[0] === FAKE_LEAK_RGB[0] && c[1] === FAKE_LEAK_RGB[1] && c[2] === FAKE_LEAK_RGB[2]) c[1] = 1;
  return c;
}

const ASPECT_RATIO: Record<string, number> = {
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
  '3:2': 3 / 2,
  '2:3': 2 / 3,
  '16:9': 16 / 9,
  '9:16': 9 / 16,
};

/**
 * ARD 06: a patterned PNG for a workspace concept: bands and blocks whose positions, lightness and
 * colours come from sha256 of the instruction (and the concept index), at the requested aspect
 * ("auto" uses the first image's shape), long edge 1024 unless asked otherwise. Deterministic, so
 * the same instruction always gives the same picture, and different instructions differ visibly.
 */
export function patternedConcept(req: ImageEditRequest, index = 0) {
  const digest = createHash('sha256')
    .update(`${req.instruction}:${index}${req.seed === undefined ? '' : `:seed:${req.seed}`}`)
    .digest();
  const first = req.images[0]!;
  const ratio =
    req.output?.aspect && req.output.aspect !== 'auto'
      ? ASPECT_RATIO[req.output.aspect]!
      : first.width / first.height;
  const longEdge = Math.min(req.output?.long_edge ?? 1024, 1024);
  const width = ratio >= 1 ? longEdge : Math.round(longEdge * ratio);
  const height = ratio >= 1 ? Math.round(longEdge / ratio) : longEdge;
  const rgb = new Uint8Array(width * height * 3);
  // Vertical bands: 3 to 6 with widths and colours from the digest.
  const bands = 3 + (digest[0]! % 4);
  const cuts = [0];
  for (let b = 1; b < bands; b++)
    cuts.push(Math.floor((width * (b + (digest[b]! % 50) / 100)) / bands));
  cuts.push(width);
  const bandColour = (b: number): [number, number, number] => conceptColour(digest, 3 * b + 1);
  for (let y = 0; y < height; y++) {
    let band = 0;
    for (let x = 0; x < width; x++) {
      while (x >= cuts[band + 1]!) band++;
      const c = bandColour(band);
      // A horizontal shade so no picture is flat.
      const shade = Math.floor((y / height) * 40);
      const o = (y * width + x) * 3;
      rgb[o] = Math.max(0, c[0] - shade);
      rgb[o + 1] = Math.max(0, c[1] - shade);
      rgb[o + 2] = Math.max(0, c[2] - shade);
    }
  }
  // Two to four blocks at digest positions, dark or light.
  const blocks = 2 + (digest[20]! % 3);
  for (let k = 0; k < blocks; k++) {
    const x0 = Math.floor(((digest[21 + k]! % 70) / 100) * width);
    const y0 = Math.floor(((digest[25 + k]! % 70) / 100) * height);
    const w = Math.floor(width * (0.12 + (digest[29 - k]! % 20) / 100));
    const h = Math.floor(height * (0.12 + (digest[16 + k]! % 20) / 100));
    const v = digest[10 + k]! % 2 === 0 ? 20 : 235;
    for (let y = y0; y < Math.min(height, y0 + h); y++)
      for (let x = x0; x < Math.min(width, x0 + w); x++)
        rgb.fill(v, (y * width + x) * 3, (y * width + x) * 3 + 3);
  }
  return { bytes: encodePng(width, height, 3, rgb), mime: 'image/png' as const, width, height };
}

export class FakeAdapter implements AiProvider {
  readonly name = 'fake';
  readonly safety = FAKE_SAFETY;
  readonly features = FAKE_FEATURES;

  /** `readInput` lets the fake honour a mask pixel by pixel (ARD 03B); without it the output is solid. */
  constructor(private readonly readInput?: FakeInputReader) {}

  async analyseImage(req: StructuredRequest): Promise<StructuredResult> {
    const started = Date.now();
    await inject(req);
    return structured(req, started);
  }

  async generateText(req: StructuredRequest): Promise<StructuredResult> {
    const started = Date.now();
    await inject(req);
    return structured(req, started);
  }

  async editImage(req: ImageEditRequest): Promise<ImageResult> {
    const started = Date.now();
    await inject(req);
    // The seed joins the hash only when one is given, so requests without a seed keep their bytes.
    const digest = createHash('sha256')
      .update(req.seed === undefined ? key(req) : `${key(req)}:seed:${req.seed}`)
      .digest();
    let concepts;
    if (req.mask) {
      concepts = await this.masked(req, digest);
    } else if (req.capability === 'plan_render') {
      concepts = fakePlanRenderConcepts(req);
    } else if (req.output) {
      // ARD 06: workspace runs ask for an output; a patterned picture per instruction.
      concepts = Array.from({ length: req.concepts }, (_, i) => patternedConcept(req, i));
    } else {
      concepts = Array.from({ length: req.concepts }, (_, i) => ({
        bytes: solidPng(320, 240, conceptColour(digest, i)),
        mime: 'image/png' as const,
        width: 320,
        height: 240,
      }));
    }
    return {
      concepts,
      usage: { tokens_in: 1120 * req.images.length, tokens_out: 0, images_out: req.concepts },
      provider: 'fake',
      model_id: req.model_id,
      region: 'local',
      latency_ms: Date.now() - started,
      notes: [],
      seed_used: req.seed ?? null,
    };
  }

  /**
   * A masked edit at the mask's size: where the port mask's alpha is 0 (edit) the pixel takes the
   * concept colour, everywhere else the leak colour. Without a reader, a solid concept-coloured image.
   */
  private async masked(req: ImageEditRequest, digest: Buffer) {
    const mask = req.mask!;
    const width = mask.width;
    const height = mask.height;
    let alpha: Uint8Array | null = null;
    if (this.readInput) {
      const decoded = decodePng(await this.readInput(mask.url));
      if (decoded.width !== width || decoded.height !== height) {
        throw new AiProviderError('bad_request', 'mask_size_mismatch');
      }
      alpha = new Uint8Array(width * height);
      for (let p = 0; p < width * height; p++) alpha[p] = decoded.rgba[p * 4 + 3]!;
    }
    return Array.from({ length: req.concepts }, (_, i) => {
      const colour = conceptColour(digest, i);
      if (!alpha) {
        return {
          bytes: solidPng(width, height, colour),
          mime: 'image/png' as const,
          width,
          height,
        };
      }
      const rgb = new Uint8Array(width * height * 3);
      for (let p = 0; p < width * height; p++)
        rgb.set(alpha[p] === 0 ? colour : FAKE_LEAK_RGB, p * 3);
      return { bytes: encodePng(width, height, 3, rgb), mime: 'image/png' as const, width, height };
    });
  }

  /**
   * ARD 03B: one deterministic rectangle per label (position from the label's hash), one per box
   * (the box itself) and, for points only, one around the positive points. Masks are grey PNGs at
   * the image's declared size, white 255 = object, black 0 = background; scores 0.9.
   */
  async segment(req: SegmentRequest): Promise<SegmentResult> {
    const started = Date.now();
    await inject(req);
    const { width, height } = req.image;
    const rects: { label: string | null; x0: number; y0: number; x1: number; y1: number }[] = [];
    for (const label of req.labels) {
      const h = createHash('sha256').update(label).digest();
      const x0 = (h[0]! / 255) * 0.5;
      const y0 = (h[1]! / 255) * 0.5;
      rects.push({
        label,
        x0,
        y0,
        x1: x0 + 0.25 + (h[2]! / 255) * 0.25,
        y1: y0 + 0.25 + (h[3]! / 255) * 0.25,
      });
    }
    for (const b of req.boxes) {
      rects.push({
        label: null,
        x0: Math.min(b.x0, b.x1),
        y0: Math.min(b.y0, b.y1),
        x1: Math.max(b.x0, b.x1),
        y1: Math.max(b.y0, b.y1),
      });
    }
    const positive = req.points.filter((p) => p.positive);
    if (rects.length === 0 && positive.length > 0) {
      const xs = positive.map((p) => p.x);
      const ys = positive.map((p) => p.y);
      rects.push({
        label: null,
        x0: Math.max(0, Math.min(...xs) - 0.05),
        y0: Math.max(0, Math.min(...ys) - 0.05),
        x1: Math.min(1, Math.max(...xs) + 0.05),
        y1: Math.min(1, Math.max(...ys) + 0.05),
      });
    }
    const masks: SegmentMask[] = rects.slice(0, req.max_masks).map((r) => {
      const grey = new Uint8Array(width * height);
      const px0 = Math.floor(r.x0 * width);
      const px1 = Math.ceil(r.x1 * width);
      const py0 = Math.floor(r.y0 * height);
      const py1 = Math.ceil(r.y1 * height);
      for (let y = py0; y < Math.min(py1, height); y++)
        grey.fill(255, y * width + px0, y * width + Math.min(px1, width));
      return {
        label: r.label,
        score: 0.9,
        bytes: encodePng(width, height, 1, grey),
        width,
        height,
        box: { x0: r.x0, y0: r.y0, x1: Math.min(1, r.x1), y1: Math.min(1, r.y1) },
      };
    });
    return {
      masks,
      usage: { tokens_in: 0, tokens_out: 0, images_out: masks.length },
      provider: 'fake',
      model_id: req.model_id,
      region: 'local',
      latency_ms: Date.now() - started,
      notes: [],
    };
  }

  /** The fake costs nothing; the basis says so, so a cost report never shows an invented price. */
  /**
   * G-11: text to image on the fake (local and test only). A patterned picture per instruction and
   * concept at the asked aspect (1024 long edge at most); `negative` joins the hash so it is visible
   * in tests that it reached the call.
   */
  async generateImage(req: ImageGenerateRequest): Promise<ImageResult> {
    const started = Date.now();
    const base: ImageEditRequest = {
      capability: req.capability,
      model_id: req.model_id,
      prompt_version: req.prompt_version,
      instruction: `${req.instruction}${req.negative ? ` not:${req.negative}` : ''}`,
      images: [
        {
          file_id: '00000000-0000-4000-8000-000000000000',
          url: 'fake:',
          mime: 'image/png',
          width: 1024,
          height: 768,
          sha256: '0'.repeat(64),
          role: 'room',
        },
      ],
      concepts: req.concepts,
      ...(req.seed === undefined ? {} : { seed: req.seed }),
      output: { aspect: req.output?.aspect ?? '4:3', long_edge: req.output?.long_edge ?? 1024 },
      ...(req.test ? { test: req.test } : {}),
    };
    await inject(base);
    return {
      concepts: Array.from({ length: req.concepts }, (_, i) => patternedConcept(base, i)),
      usage: { tokens_in: 0, tokens_out: 0, images_out: req.concepts },
      provider: 'fake',
      model_id: req.model_id,
      region: 'local',
      latency_ms: Date.now() - started,
      notes: [],
      seed_used: req.seed ?? null,
    };
  }

  estimate(
    _op: AiOperation,
    _req:
      StructuredRequest | ImageEditRequest | SegmentRequest | ImageGenerateRequest | UpscaleRequest,
  ): CostEstimate {
    return { paise: 0, basis: 'fake adapter: no provider price' };
  }

  health(): Promise<{ ok: boolean; latency_ms: number }> {
    return Promise.resolve({ ok: true, latency_ms: 0 });
  }
}

/**
 * Scenario 2 W2.02: a board brief from the request's item lines ("item <id> <type>: <words>"). Each
 * item gives one field that cites it: a picture a style, a swatch the colours, a product furniture, a
 * note a room wish. Deterministic, so the tests and the eval read the same answer every time.
 */
export function fakeBoardBrief(userText: string): {
  items: { kind: string; text: string; source_ids: string[] }[];
} {
  const items: { kind: string; text: string; source_ids: string[] }[] = [];
  for (const m of userText.matchAll(/^item ([0-9a-f-]{36}) (\w+): (.*)$/gm)) {
    const [, id, type, words] = m as unknown as [string, string, string, string];
    const text = words.trim().slice(0, 120) || 'From the board';
    const kind =
      type === 'image'
        ? 'style'
        : type === 'swatch'
          ? 'palette'
          : type === 'product'
            ? 'furniture'
            : 'room';
    items.push({ kind, text: kind === 'style' ? `A look like ${text}` : text, source_ids: [id] });
    if (items.length >= 12) break;
  }
  return { items };
}
