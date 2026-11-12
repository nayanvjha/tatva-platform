import { createHash } from 'node:crypto';
import type {
  ImageConcept,
  ImageEditRequest,
  PlanBriefDraft,
  PlanEditStepOutput,
  PlanExplanationOutput,
} from '@tatva/contracts';
import { solidPng } from './png';

/**
 * DS-042 (D-DS-200 to D-DS-203): deterministic fake behaviour for the four Design Studio
 * capabilities. Outputs depend only on the input, so the same input gives the same output. The
 * fake never fills plot size, facing or budget, never writes a coordinate or a size, and cites only
 * rule ids it was given. Every Studio switch is off (MVP-D-003; OD-02, OD-03, OD-08 open).
 */

/**
 * The fixed phrase that makes the brief fake fill sample values (home, bedrooms, bathrooms,
 * kitchen) WITHOUT quotes, as a model that did not quote would. The engine merge keeps none of
 * them, so tests can prove an unquoted value never reaches the brief. Plot size, facing and budget
 * stay null.
 */
export const FAKE_PLAN_BRIEF_MARKER = '[[fake:plan-brief]]';

/** Makes the render fake drift away from its input image (for DS-048's consistency check tests). */
export const FAKE_PLAN_DRIFT_MARKER = '[[fake:drift]]';

/** The fixed reply of the edit fake (no tools: DS-045 decides how tools are called). */
export const FAKE_PLAN_EDIT_REPLY =
  'I cannot change the plan yet. Use the editor tools, or say what you would like and I will note it.';

const NO_FLAGS = { injection_suspected: false } as const;

const NONE = { value: null, quote: null } as const;

/**
 * DS-044 (D-DS-232): the fixed phrases the brief fake reads, each quoted from the person's text as
 * written. Everything else is null, so CI exercises the quoted path without a model.
 */
const FAKE_BRIEF_PHRASES = {
  bedrooms: /\b([1-4])\s?bhk\b/i,
  plot: /\b(\d{1,3}(?:\.\d)?)\s?(?:x|by)\s?(\d{1,3}(?:\.\d)?)\s?(feet|ft|metres|meters|m)\b/i,
  facing: /\b(north|east|south|west)[- ]facing\b/i,
  facingHi: /(पूर्व|पश्चिम|उत्तर|दक्षिण)\s?मुखी/,
  flat: /\b(flat|apartment)\b|फ्लैट/i,
  house: /\b(independent house|villa|bungalow)\b/i,
  openKitchen: /\bopen kitchen\b/i,
  pooja: /\bpooja room\b/i,
  study: /\bstudy\b/i,
  vastu: /\bvastu\b/i,
  band: /\b(premium|luxury)\b/i,
};
const HINDI_FACING = { पूर्व: 'east', पश्चिम: 'west', उत्तर: 'north', दक्षिण: 'south' } as const;

export function fakePlanBriefDraft(text: string): PlanBriefDraft {
  const p = FAKE_BRIEF_PHRASES;
  const sample = text.includes(FAKE_PLAN_BRIEF_MARKER);
  const bed = p.bedrooms.exec(text);
  const plot = p.plot.exec(text);
  const facing = p.facing.exec(text);
  const facingHi = p.facingHi.exec(text);
  const flat = p.flat.exec(text);
  const house = p.house.exec(text);
  const kitchen = p.openKitchen.exec(text);
  const vastu = p.vastu.exec(text);
  const band = p.band.exec(text);
  const item = <T extends string>(re: RegExp, value: T) => {
    const m = re.exec(text);
    return m ? [{ value, quote: m[0] }] : [];
  };
  const home = flat
    ? { value: 'apartment' as const, quote: flat[0] }
    : house
      ? { value: 'independent_house' as const, quote: house[0] }
      : sample
        ? { value: 'independent_house' as const, quote: null }
        : NONE;
  return {
    home,
    plot: plot
      ? {
          width: Number(plot[1]),
          depth: Number(plot[2]),
          unit: plot[3]!.toLowerCase().startsWith('f') ? 'ft' : 'm',
          quote: plot[0],
        }
      : null,
    facing: facing
      ? { value: facing[1]!.toLowerCase() as 'north', quote: facing[0] }
      : facingHi
        ? { value: HINDI_FACING[facingHi[1] as keyof typeof HINDI_FACING], quote: facingHi[0] }
        : NONE,
    bedrooms: bed
      ? { value: Number(bed[1]), quote: bed[0] }
      : sample
        ? { value: 3, quote: null }
        : NONE,
    bathrooms: sample ? { value: 2, quote: null } : NONE,
    kitchen: kitchen
      ? { value: 'open', quote: kitchen[0] }
      : sample
        ? { value: 'closed', quote: null }
        : NONE,
    extras: [...item(p.pooja, 'pooja' as const), ...item(p.study, 'study' as const)],
    priorities: [],
    vastu: vastu ? { value: true, quote: vastu[0] } : NONE,
    budget: band ? { value: band[1]!.toLowerCase() as 'premium', quote: band[0] } : NONE,
    questions:
      home.value === null
        ? [
            {
              field: 'home',
              text: 'Which kind of home is it, an apartment or an independent house?',
            },
          ]
        : [],
    language: /[\u0900-\u097F]/.test(text) ? 'hi' : 'en',
    flags: { ...NO_FLAGS },
  };
}

export function fakePlanEditStep(_text: string): PlanEditStepOutput {
  return { reply: FAKE_PLAN_EDIT_REPLY, tools: [], flags: { ...NO_FLAGS } };
}

/** Rule ids the caller lists on a line `Rules: a, b, c` in the user text (the explain request format). */
export function planRuleIdsFromText(text: string): string[] {
  const line = /^Rules:[ \t]*(.*)$/m.exec(text)?.[1] ?? '';
  return [
    ...new Set(
      line
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^[a-z][a-z0-9_.-]{0,79}$/.test(s)),
    ),
  ].slice(0, 20);
}

export function fakePlanExplanation(ruleIds: readonly string[]): PlanExplanationOutput {
  return {
    explanations: ruleIds.slice(0, 20).map((rule_id) => ({
      rule_id,
      text: `The plan checker raised ${rule_id}. Open the finding to see what it refers to.`,
    })),
    flags: { ...NO_FLAGS },
  };
}

/**
 * Render concepts on the fake (D-DS-203). An adapter receives only a signed URL for each input,
 * never the bytes, and the fake makes no network call, so it cannot recolour the pixels. Instead
 * each concept keeps the first input's aspect ratio (long edge 320) and takes its colour from that
 * input's sha256, so the same input image gives the same concepts whatever the instruction. With
 * `[[fake:drift]]` in the instruction the colour comes from the instruction instead (a drifted
 * render, for consistency-check tests).
 */
export function fakePlanRenderConcepts(req: ImageEditRequest): ImageConcept[] {
  const first = req.images[0]!;
  const long = 320;
  const scale = long / Math.max(first.width, first.height);
  const width = Math.max(1, Math.round(first.width * scale));
  const height = Math.max(1, Math.round(first.height * scale));
  const drift = req.instruction.includes(FAKE_PLAN_DRIFT_MARKER);
  const seed = createHash('sha256')
    .update(drift ? `drift:${req.instruction}` : `input:${first.sha256}`)
    .digest();
  return Array.from({ length: req.concepts }, (_, i) => ({
    bytes: solidPng(width, height, [seed[i % 32]!, seed[(i + 7) % 32]!, seed[(i + 13) % 32]!]),
    mime: 'image/png' as const,
    width,
    height,
  }));
}
