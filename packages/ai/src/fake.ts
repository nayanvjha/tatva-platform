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
  design_brief: {
    summary: 'A warm, calm living room that keeps the existing windows.',
    sections: [{ title: 'Direction', body: 'Soft neutrals with oak and cane accents.' }],
    flags: { injection_suspected: false },
  },
  moodboard: {
    colours: ['#e8e1d5', '#c8b9a6', '#7d5d2e', '#4a453e'],
    materials: ['oak', 'cane', 'brass'],
    furniture: ['sofa', 'armchair'],
    flags: { injection_suspected: false },
  },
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

/** Room analysis for an intake fixture photo: its refusal or warning, otherwise the fixed output. */
function roomAnalysis(req: StructuredRequest): Record<string, unknown> {
  const base = FAKE_OUTPUTS.room_analysis!;
  const fixture = req.images[0] ? intakeFixture(req.images[0].sha256) : undefined;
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

function structured(req: StructuredRequest, started: number): StructuredResult {
  const output = (req.user_text.includes('[[fake:output]]')
    ? safeParse(req.user_text)
    : undefined) ??
    (req.capability === 'room_analysis' ? roomAnalysis(req) : undefined) ??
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
    const concepts = Array.from({ length: req.concepts }, (_, i) => ({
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
