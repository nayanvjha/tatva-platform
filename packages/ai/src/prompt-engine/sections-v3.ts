import {
  roomLogicKeys,
  styleSpec,
  type ConceptDirection,
  type GenerationSpec,
  type RoomLogicKey,
  type RoomReadingV3,
  type SpecPreferences,
  type StyleSpec,
} from '@tatva/contracts';
import type { CompilerFragmentsV3 } from './fragments';
import { choiceSentences, colourWord } from './sections';

/**
 * ARD 07: the compiler v3 sections beyond v2: `room_logic`, the full style spec in `style`, the
 * `preferences` section, and the style's avoid list and avoided materials in `negative`.
 */
export const SECTION_IDS_V3 = [
  'system_rules',
  'room_facts',
  'room_logic',
  'style',
  'preferences',
  'user_instruction',
  'preservation',
  'reference_guidance',
  'negative',
  'provider_format',
] as const;

const words = (slug: string) => slug.replace(/[_-]+/g, ' ').trim();

/** The style spec a concept follows: its direction's slug, else the spec's chosen style. */
export function conceptStyle(
  d: ConceptDirection | undefined,
  spec: GenerationSpec,
): StyleSpec | null {
  return styleSpec(d?.style_slug ?? null) ?? styleSpec(spec.style_slug ?? null);
}

/** The room logic keys for this spec and reading (Auto: the reading's guess; compact adds one). */
export function specRoomLogic(spec: GenerationSpec, reading: RoomReadingV3 | null): RoomLogicKey[] {
  return roomLogicKeys(spec.room_type, reading);
}

export function roomLogic(f: CompilerFragmentsV3, keys: readonly RoomLogicKey[]): string {
  return keys.map((k) => f[k]).join(' ');
}

/** The style section with the full spec (no avoid list: that goes in `negative`). */
export function styleV3(
  d: ConceptDirection | undefined,
  s: StyleSpec | null,
  styleName: string | null,
  spec: GenerationSpec,
  withTextures: boolean,
): string {
  const parts: string[] = [];
  if (s) {
    parts.push(`Style: ${s.display_name}. ${s.summary}`);
    parts.push(`Style materials: ${s.materials.map(words).join(', ')}.`);
  } else if (styleName) parts.push(`Style: ${styleName}.`);
  if (d) {
    parts.push(`Design direction: ${d.label}.`);
    if (d.emphasis) parts.push(`${d.emphasis.replace(/"/g, "'")}.`.replace(/\.\.$/, '.'));
  }
  const palette = d?.palette?.length ? d.palette : (s?.palette ?? []);
  if (palette.length)
    parts.push(`Colours: ${palette.map((h) => `${colourWord(h)} (${h})`).join(', ')}.`);
  if (d?.materials?.length) parts.push(`Materials: ${d.materials.map(words).join(', ')}.`);
  const furniture = d?.furniture_language?.length
    ? d.furniture_language
    : (s?.furniture_language ?? []);
  if (furniture.length) parts.push(`Furniture: ${furniture.join('; ')}.`);
  const light = d?.lighting?.length ? d.lighting : (s?.lighting_approach ?? []);
  if (light.length) parts.push(`Light: ${light.join('; ')}.`);
  if (withTextures && s) parts.push(`Textures: ${s.textures.map(words).join(', ')}.`);
  parts.push(...choiceSentences(spec));
  return parts.join(' ');
}

const MOOD: Record<string, string> = {
  warm_neutrals: 'warm neutrals',
  cool_neutrals: 'cool neutrals',
  earthy: 'earthy colours',
  light_airy: 'light and airy colours',
  deep_moody: 'deep, moody colours',
  bold_accents: 'bold accents',
};

/** Soft guidance from what the person kept before (per project). */
export function preferencesSection(
  p: SpecPreferences | undefined,
  spec: GenerationSpec,
  slug: string | null,
): string {
  if (!p) return '';
  const parts: string[] = [];
  if (p.liked_materials.length)
    parts.push(
      `Where it fits, the person liked these materials before: ${p.liked_materials.map(words).join(', ')}.`,
    );
  if (p.colour_mood && spec.colour_mood === 'auto')
    parts.push(`They lean towards ${MOOD[p.colour_mood] ?? words(p.colour_mood)}.`);
  if (slug && p.liked_styles.includes(slug)) parts.push('They kept a design in this style before.');
  return parts.join(' ');
}

/** The core negative plus the style's avoid list, avoided materials and disliked styles. */
export function negativeV3(
  f: CompilerFragmentsV3,
  s: StyleSpec | null,
  p: SpecPreferences | undefined,
): string {
  const parts = [f['negative.core']];
  if (s) parts.push(`Avoid: ${s.avoid.join('; ')}.`);
  if (p?.avoid_materials.length)
    parts.push(`Do not use these materials: ${p.avoid_materials.map(words).join(', ')}.`);
  const disliked = (p?.disliked_styles ?? [])
    .map((x) => styleSpec(x)?.display_name)
    .filter((x): x is string => !!x && x !== s?.display_name);
  if (disliked.length) parts.push(`Do not make it look ${disliked.join(' or ')}.`);
  return parts.join(' ');
}
