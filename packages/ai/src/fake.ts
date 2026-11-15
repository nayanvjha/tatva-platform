import { createHash } from 'node:crypto';
import {
  AiProviderError,
  type AiOperation,
  type AiProvider,
  type CostEstimate,
  type ImageEditRequest,
  type ImageResult,
  type ProviderSafety,
  type StructuredRequest,
  type StructuredResult,
} from '@tatva/contracts';
import { FAKE_ASSISTANT_DEFAULT, fakeAssistantStep } from './fake-assistant';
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
import { solidPng } from './png';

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

function key(
  req: { capability: string; images: { sha256: string }[] } & Record<string, unknown>,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        c: req.capability,
        i: req.images.map((i) => i.sha256),
        u: req.user_text ?? req.instruction,
      }),
    )
    .digest('hex');
}

async function inject(req: StructuredRequest | ImageEditRequest): Promise<void> {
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

/** Room analysis for an intake fixture photo: its refusal or warning, otherwise the fixed output. */
function roomAnalysis(req: StructuredRequest): Record<string, unknown> {
  const fixture = req.images[0] ? intakeFixture(req.images[0].sha256) : undefined;
  // EC-008: the p2 schema (or no active prompt, as in tests) takes `details`; a p1 schema does not.
  const props = (req.schema as { properties?: Record<string, unknown> }).properties;
  const wantsDetails = !props || 'details' in props;
  const details = fixture?.refusal
    ? { walls_visible: 'unclear', openings: [], materials: [], furniture: [], lighting: [] }
    : FAKE_ROOM_DETAILS;
  const base = {
    ...FAKE_OUTPUTS.room_analysis!,
    ...(wantsDetails ? { details } : {}),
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

function structured(req: StructuredRequest, started: number): StructuredResult {
  const output = (req.user_text.includes('[[fake:output]]')
    ? safeParse(req.user_text)
    : undefined) ??
    (req.capability === 'room_analysis' ? roomAnalysis(req) : undefined) ??
    (req.capability === 'moodboard' ? moodboard(req) : undefined) ??
    (req.capability === 'design_assistant' ? fakeAssistantStep(req.user_text) : undefined) ??
    (req.capability === 'pro_brief' ? fakeProBrief(req.user_text) : undefined) ??
    (req.capability === 'boq_draft' ? fakeQuotation(req.user_text) : undefined) ??
    (req.capability === 'client_update' ? fakeClientUpdate(req.user_text) : undefined) ??
    // DS-042 (D-DS-203): the Studio capabilities, keyed by the text only.
    (req.capability === 'plan_brief' ? fakePlanBriefDraft(req.user_text) : undefined) ??
    (req.capability === 'plan_edit' ? fakePlanEditStep(req.user_text) : undefined) ??
    (req.capability === 'plan_explain'
      ? fakePlanExplanation(planRuleIdsFromText(req.user_text), planTemplateFromText(req.user_text))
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

/** Test hook: `[[fake:output]]{...json...}` in the user text makes the fake return that JSON (eval harness). */
function safeParse(text: string): unknown {
  const raw = text.split('[[fake:output]]')[1];
  if (raw === undefined) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return 'not json';
  }
}

export class FakeAdapter implements AiProvider {
  readonly name = 'fake';
  readonly safety = FAKE_SAFETY;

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
    const seed = createHash('sha256').update(key(req)).digest();
    const concepts =
      req.capability === 'plan_render'
        ? fakePlanRenderConcepts(req)
        : Array.from({ length: req.concepts }, (_, i) => ({
            bytes: solidPng(320, 240, [seed[i % 32]!, seed[(i + 7) % 32]!, seed[(i + 13) % 32]!]),
            mime: 'image/png' as const,
            width: 320,
            height: 240,
          }));
    return {
      concepts,
      usage: { tokens_in: 1120 * req.images.length, tokens_out: 0, images_out: req.concepts },
      provider: 'fake',
      model_id: req.model_id,
      region: 'local',
      latency_ms: Date.now() - started,
    };
  }

  /** The fake costs nothing; the basis says so, so a cost report never shows an invented price. */
  estimate(_op: AiOperation, _req: StructuredRequest | ImageEditRequest): CostEstimate {
    return { paise: 0, basis: 'fake adapter: no provider price' };
  }

  health(): Promise<{ ok: boolean; latency_ms: number }> {
    return Promise.resolve({ ok: true, latency_ms: 0 });
  }
}
