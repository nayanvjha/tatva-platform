import { materialCardFor, paletteRoles, type PaletteRole } from '@tatva/core';
import type { ConceptDirection, GenerationSpec, StyleSpec } from '@tatva/contracts';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import type { CompilerFragmentsV11 } from './fragments';
import { cleanKeepList } from './keep-list';
import { choiceSentences, colourWord } from './sections';

/**
 * T2-5 (compiler v11): the design knowledge module (`@tatva/core` design-knowledge, T2-2) used in
 * the generation brief, not only on the moodboard:
 * - each palette colour gets its job from `paletteRoles` (walls about 60%, curtains, upholstery and
 *   rugs about 30%, small accents about 10%; frames and legs; small touches);
 * - each concept material with a card gets where it goes and the local Indian option.
 * The card "where" words are moodboard copy, so only the parts that cannot contradict the
 * preservation rules are used: nothing that names a door, window, sill, floor, built-in, kitchen
 * or bathroom fitting, a handle, a new ceiling light, or a furniture type the room may not have (a bed, a
 * sofa, a dining table). No budget band, no measurement, no price.
 */

const words = (slug: string) => slug.replace(/[_-]+/g, ' ').trim();

/** Card "where" parts never sent to the image model (fixed elements, built-ins, furniture types). */
const UNSAFE_WHERE_RE =
  /\b(doors?|windows?|sills?|thresholds?|shutters?|kitchen|vanity|counters?|backsplash|bathroom|partition|pendant|panel|panelling|battens?|tv|floors?|tiles?|feature wall|whole room|storage|wardrobes?|handles?|dining|sofa|bed|bench|coffee table|sideboard|chairs?)\b/i;

/** The safe "where" parts of a card, at most `max`. */
export function safeWhere(use: string, max = 2): string[] {
  return use
    .split(/,\s*|\s+or\s+/)
    .map((x) => x.trim())
    .filter((x) => x && !UNSAFE_WHERE_RE.test(x))
    .slice(0, max);
}

/** The card's local option, unless it names a size, a price or brands. */
export function safeLocal(local: string): string | null {
  if (MEASUREMENT_RE.test(local) || MONEY_RE.test(local) || /\bbrands?\b/i.test(local)) return null;
  return local;
}

/** True when the member keeps the walls (wall setting "keep", or the chat keep list names them). */
export function wallsLocked(spec: GenerationSpec, keepList?: readonly string[] | null): boolean {
  if (spec.materials.walls === 'keep') return true;
  return cleanKeepList(keepList).some((k) =>
    /\b(walls|wall colou?rs?|wall paint|paint|wall finish|wallpaper|wall texture)\b/i.test(k),
  );
}

export interface PaletteJob {
  hex: string;
  name: string;
  role: PaletteRole;
}

/** The palette with each colour's job (`paletteRoles` of the core design knowledge). */
export function paletteJobs(palette: readonly string[]): PaletteJob[] {
  return paletteRoles(palette.map((hex) => ({ hex, name: colourWord(hex) }))).map((c) => ({
    hex: c.hex,
    name: c.name,
    role: c.role,
  }));
}

const ROLE_ORDER: PaletteRole[] = ['main', 'secondary', 'accent', 'anchor', 'support'];

/** "Colours by job: pale beige (#e9dfcf) on the walls, about 60%; ...". */
export function paletteJobsLine(
  f: CompilerFragmentsV11,
  palette: readonly string[],
  lockedWalls: boolean,
): string {
  if (palette.length === 0) return '';
  const jobs = paletteJobs(palette);
  const key: Record<PaletteRole, keyof CompilerFragmentsV11> = {
    main: lockedWalls ? 'style11.role.main_walls_kept' : 'style11.role.main',
    secondary: 'style11.role.secondary',
    accent: 'style11.role.accent',
    anchor: 'style11.role.anchor',
    support: 'style11.role.support',
  };
  const parts = ROLE_ORDER.flatMap((role) => {
    const of = jobs.filter((j) => j.role === role);
    if (of.length === 0) return [];
    // Frames and small touches are minor jobs: named without their hex to save length.
    const minor = role === 'anchor' || role === 'support';
    const list = of.map((j) => (minor ? j.name : `${j.name} (${j.hex})`)).join(' and ');
    return [`${list} ${f[key[role]]}`];
  });
  return f['style11.palette'].replace('{items}', parts.join('; '));
}

/**
 * Detail of the material line: 2 up to three materials with two places each and the local option,
 * 1 up to two materials with one place each, 0 names only.
 */
export type MaterialDetail = 0 | 1 | 2;

/** "Materials: light oak for storage fronts and side tables, locally oak-look veneer on ply; ...". */
export function materialGuideLine(
  f: CompilerFragmentsV11,
  materials: readonly string[],
  detail: MaterialDetail,
): string {
  if (materials.length === 0) return '';
  let guided = 0;
  const parts = materials.map((m) => {
    const name = words(m);
    const hit = detail > 0 && guided < (detail === 2 ? 3 : 2) ? materialCardFor(m) : null;
    if (!hit) return name;
    const where = safeWhere(hit.card.use, detail === 2 ? 2 : 1);
    const local = detail === 2 ? safeLocal(hit.card.local) : null;
    if (where.length === 0 && !local) return name;
    guided += 1;
    const w = where.length ? ` ${f['style11.material.where']} ${where.join(' and ')}` : '';
    const l = local ? `, ${f['style11.material.local']} ${local}` : '';
    return `${name}${w}${l}`;
  });
  return f['style11.materials'].replace('{items}', parts.join('; '));
}

/**
 * The v11 style section: v3's style section with the palette by job and the materials with where
 * they go. To save length for them, the style's own material list is not repeated when the
 * direction names its materials, and the direction label is not repeated when it is the style name.
 */
export function styleV11(
  f: CompilerFragmentsV11,
  d: ConceptDirection | undefined,
  s: StyleSpec | null,
  styleName: string | null,
  spec: GenerationSpec,
  withTextures: boolean,
  o: { detail: MaterialDetail; lockedWalls: boolean },
): string {
  const parts: string[] = [];
  if (s) {
    parts.push(`Style: ${s.display_name}. ${s.summary}`);
    if (!d?.materials?.length) parts.push(`Style materials: ${s.materials.map(words).join(', ')}.`);
  } else if (styleName) parts.push(`Style: ${styleName}.`);
  if (d) {
    if (!s || d.label.trim().toLowerCase() !== s.display_name.toLowerCase())
      parts.push(`Design direction: ${d.label}.`);
    if (d.emphasis) parts.push(`${d.emphasis.replace(/"/g, "'")}.`.replace(/\.\.$/, '.'));
  }
  const palette = d?.palette?.length ? d.palette : (s?.palette ?? []);
  const colours = paletteJobsLine(f, palette, o.lockedWalls);
  if (colours) parts.push(colours);
  const mats = materialGuideLine(f, d?.materials ?? [], o.detail);
  if (mats) parts.push(mats);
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
