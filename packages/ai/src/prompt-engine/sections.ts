import {
  REDESIGN_RULES,
  WORKSPACE_ROOM_TYPE_LABELS,
  type ConceptDirection,
  type GenerationSpec,
  type PreservationMode,
  type ProviderFeatures,
  type RoomReadingV3,
} from '@tatva/contracts';
import type { CompilerFragments } from './fragments';

/**
 * ARD 06 (D-ARD-11): the compiler v2 sections, in order. Each is a pure function returning text or
 * an empty string; room facts are words only, never a number.
 */
export const SECTION_IDS = [
  'system_rules',
  'room_facts',
  'style',
  'user_instruction',
  'preservation',
  'reference_guidance',
  'negative',
  'provider_format',
] as const;
export type SectionId = (typeof SECTION_IDS)[number];

const words = (slug: string) => slug.replace(/[_-]+/g, ' ').trim();

export function systemRules(f: CompilerFragments): string {
  return `${REDESIGN_RULES} ${f['rules.core']}`;
}

type Level = 'high' | 'medium' | 'low';
const SIDE: Record<string, string> = {
  left: 'the left wall',
  right: 'the right wall',
  back: 'the back wall',
  front: 'the wall behind the camera',
  unclear: 'a wall',
};

/** Room facts: sure lines (high or medium) and conditional lines (low), each a short phrase. */
export function roomFactLines(r: RoomReadingV3 | null | undefined): {
  sure: string[];
  unsure: string[];
} {
  const sure: string[] = [];
  const unsure: string[] = [];
  if (!r) return { sure, unsure };
  const add = (level: Level, fact: string, keep: string) =>
    level === 'low' ? unsure.push(`if there is ${keep}, keep it`) : sure.push(fact);
  for (const o of [...r.windows, ...r.doors]) {
    const what = words(o.kind);
    const where = SIDE[o.wall] ?? 'a wall';
    const article = /^[aeiou]/.test(what) ? 'an' : 'a';
    add(o.confidence.level, `${article} ${what} on ${where}`, `${article} ${what} on ${where}`);
  }
  if (r.ceiling.type !== 'unclear') {
    const c = `a ${words(r.ceiling.type)} ceiling`;
    add(r.ceiling.confidence.level, c, c);
  }
  if (r.floor.material) {
    const fl = `a ${r.floor.finish === 'unclear' ? '' : `${r.floor.finish} `}${words(r.floor.material)} floor`;
    add(r.floor.confidence.level, fl, fl);
  }
  if (r.camera.position !== 'unclear') {
    const height =
      r.camera.height === 'eye_level' ? 'eye-level' : r.camera.height === 'low' ? 'low' : 'high';
    const cam = `${height === 'eye-level' ? 'an' : 'a'} ${height} ${r.camera.position} view`;
    if (r.camera.confidence.level !== 'low') sure.push(cam);
  }
  if (
    r.lighting.natural_light_direction !== 'none_visible' &&
    r.lighting.confidence.level !== 'low'
  ) {
    sure.push(`daylight ${words(r.lighting.natural_light_direction)}`);
  }
  return { sure, unsure };
}

export function roomFacts(
  lines: { sure: string[]; unsure: string[] },
  withUnsure: boolean,
): string {
  const parts: string[] = [];
  if (lines.sure.length) parts.push(`The room has ${lines.sure.join(', ')}.`);
  if (withUnsure && lines.unsure.length) parts.push(`${capital(lines.unsure.join('; '))}.`);
  return parts.join(' ');
}

const capital = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** A plain colour word for a hex (hue and lightness bands), for the style section. */
export function colourWord(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const tone = l > 0.82 ? 'pale ' : l < 0.25 ? 'deep ' : '';
  if (d < 0.08) return l > 0.9 ? 'white' : l < 0.12 ? 'black' : `${tone}grey`.trim();
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const hue =
    h < 15
      ? 'red'
      : h < 40
        ? l < 0.55
          ? 'brown'
          : 'orange'
        : h < 65
          ? l < 0.5
            ? 'olive'
            : 'yellow'
          : h < 165
            ? 'green'
            : h < 200
              ? 'teal'
              : h < 255
                ? 'blue'
                : h < 290
                  ? 'purple'
                  : h < 335
                    ? 'pink'
                    : 'red';
  if (hue === 'orange' && d < 0.35 && l > 0.6) return `${tone}beige`.trim();
  return `${tone}${hue}`.trim();
}

const TIME: Record<string, string> = {
  morning: 'soft morning light',
  daylight: 'bright daylight',
  golden_hour: 'warm golden hour light',
  evening: 'evening light',
  night: 'night with the lights on',
};
const FIXTURES: Record<string, string> = {
  off: 'lights off',
  warm: 'warm lights on',
  mixed: 'a mix of warm and cool lights',
};

/** The person's closed choices as sentences (copied by code; Auto adds nothing). */
export function choiceSentences(spec: GenerationSpec): string[] {
  const out: string[] = [];
  if (spec.room_type !== 'auto')
    out.push(`The room is a ${WORKSPACE_ROOM_TYPE_LABELS[spec.room_type].toLowerCase()}.`);
  const light = [TIME[spec.lighting.time_of_day], FIXTURES[spec.lighting.fixtures]].filter(Boolean);
  if (light.length) out.push(`Lighting: ${light.join(', ')}.`);
  if (spec.colour_mood !== 'auto') out.push(`Colour mood: ${words(spec.colour_mood)}.`);
  if (spec.furnishing !== 'auto') out.push(`Furnishing: ${words(spec.furnishing)}.`);
  if (spec.plants !== 'auto') out.push(`Plants: ${words(spec.plants)}.`);
  if (spec.accessories !== 'auto') out.push(`Decor: ${words(spec.accessories)}.`);
  const floor = spec.materials.floor;
  const walls = spec.materials.walls;
  if (floor) out.push(floor === 'keep' ? 'Keep the floor as it is.' : `Floor: ${words(floor)}.`);
  if (walls)
    out.push(walls === 'keep' ? 'Keep the wall finish as it is.' : `Walls: ${words(walls)}.`);
  if (spec.camera.mode === 'manual' && spec.preservation !== 'strict') {
    out.push(
      `Camera: ${words(spec.camera.direction)} view, ${words(spec.camera.height)} height, ${words(spec.camera.lens)} lens.`,
    );
  }
  return out;
}

/** The concept's direction (name, palette words and hexes, materials, furniture, lighting). */
export function style(
  d: ConceptDirection | undefined,
  styleName: string | null,
  spec: GenerationSpec,
  withTextures: boolean,
): string {
  const parts: string[] = [];
  if (styleName) parts.push(`Style: ${styleName}.`);
  if (d) {
    parts.push(`Design direction: ${d.label}.`);
    if (d.emphasis) parts.push(`${d.emphasis.replace(/"/g, "'")}.`.replace(/\.\.$/, '.'));
    if (d.palette?.length)
      parts.push(`Colours: ${d.palette.map((h) => `${colourWord(h)} (${h})`).join(', ')}.`);
    if (withTextures && d.materials?.length)
      parts.push(`Materials: ${d.materials.map(words).join(', ')}.`);
    if (d.furniture_language?.length) parts.push(`Furniture: ${d.furniture_language.join('; ')}.`);
    if (d.lighting?.length) parts.push(`Light: ${d.lighting.join('; ')}.`);
  }
  parts.push(...choiceSentences(spec));
  return parts.join(' ');
}

export function userInstruction(words: string): string {
  return words ? `The person asks: "${words}"` : '';
}

export function preservation(f: CompilerFragments, mode: PreservationMode): string {
  return f[`preservation.${mode}`];
}

/** Filled by prompt 08 (references). */
export function referenceGuidance(): string {
  return '';
}

export function negative(f: CompilerFragments): string {
  return f['negative.core'];
}

/** Adapter-specific wrapping: the image order, the product photos, and nothing about seeds unless used. */
export function providerFormat(
  f: CompilerFragments,
  provider: string,
  features: ProviderFeatures,
  productCount: number,
  mode: PreservationMode,
): string {
  const key = (
    `format.${provider}` in f ? `format.${provider}` : 'format.fake'
  ) as keyof CompilerFragments;
  const parts = [f[key]];
  if (productCount > 0)
    parts.push(
      productCount === 1
        ? 'The next image is a product to place in the room.'
        : `The next images are products to place in the room, in order.`,
    );
  if (mode !== 'conceptual') parts.push('Keep the same picture shape as the room photo.');
  if (features.seed) parts.push('Keep the result repeatable for the same request.');
  return parts.join(' ');
}
