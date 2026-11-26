import {
  REFERENCE_ROLE_ORDER,
  sortReferences,
  styleSpec,
  type GenerationSpec,
  type ImageRole,
  type PreservationMode,
  type ProviderFeatures,
  type ReferenceAnalysis,
  type ReferenceRole,
  type SpecReference,
} from '@tatva/contracts';
import type { CompilerFragmentsV4 } from './fragments';
import { colourWord, providerFormat } from './sections';

/**
 * ARD 08: compiler v4 sections. `reference_guidance` is built only from the `ReferenceAnalysis`
 * fields and each picture's role, never from the picture's own words (`notes` never enter an
 * instruction). The `layout` role gives composition hints only in `conceptual` mode; in `strict` and
 * `flexible` the room's own layout wins and the role adds nothing.
 */

const words = (slug: string) => slug.replace(/[_-]+/g, ' ').trim();
const list = (xs: readonly string[]) => xs.map(words).join(', ');

const VIEW: Record<ReferenceAnalysis['composition']['view'], string> = {
  wide: 'a wide view of the room',
  close: 'a closer view',
  corner: 'a view from a corner',
  straight_on: 'a straight-on view',
  top_down: 'a view from above',
  detail: 'a detail view',
};
const HEIGHT: Record<ReferenceAnalysis['composition']['height'], string> = {
  low: 'from a low camera',
  eye_level: 'at eye level',
  high: 'from a high camera',
};

/** The references a spec uses (ready ones with a reading), in role order. */
export function usableReferences(spec: GenerationSpec): (SpecReference & {
  analysis: ReferenceAnalysis;
})[] {
  return sortReferences(
    spec.references.filter(
      (r): r is SpecReference & { analysis: ReferenceAnalysis } =>
        !!r.analysis && r.analysis.refusal === null,
    ),
  );
}

const ROLE_WORD: Record<ReferenceRole, string> = {
  style: 'style',
  colour: 'colour',
  material: 'materials',
  furniture: 'furniture',
  lighting: 'lighting',
  layout: 'composition',
};

/** Whether a role says anything in this preservation mode (layout only in conceptual). */
export function roleApplies(role: ReferenceRole, mode: PreservationMode): boolean {
  return role !== 'layout' || mode === 'conceptual';
}

/** One reference's guidance sentence from its role and reading (empty when the role adds nothing). */
export function referenceLine(
  role: ReferenceRole,
  a: ReferenceAnalysis,
  mode: PreservationMode,
): string {
  const from = `From the ${ROLE_WORD[role]} inspiration`;
  switch (role) {
    case 'style': {
      const parts: string[] = [];
      if (a.style_words.length) parts.push(`take the style: ${list(a.style_words)}`);
      const s = styleSpec(a.style_match);
      if (s)
        parts.push(
          `close to ${s.display_name}, with ${list(s.materials.slice(0, 3))} and ${s.furniture_language[0]!.toLowerCase()}`,
        );
      return parts.length ? `${from}, ${parts.join('; ')}.` : '';
    }
    case 'colour':
      return `${from}, take the colours: ${a.palette.map((h) => `${colourWord(h)} (${h})`).join(', ')}.`;
    case 'material':
      return a.materials.length
        ? `${from}, take the materials and textures: ${list(a.materials)}.`
        : '';
    case 'furniture':
      return a.furniture.length
        ? `${from}, take the furniture types and shapes: ${list(a.furniture)}.`
        : '';
    case 'lighting': {
      const parts = [
        ...(a.lighting.length ? [`the lighting: ${list(a.lighting)}`] : []),
        ...(a.mood.length ? [`the mood: ${list(a.mood)}`] : []),
      ];
      return parts.length ? `${from}, take ${parts.join(' and ')}.` : '';
    }
    case 'layout':
      return roleApplies('layout', mode)
        ? `${from}, take only the composition idea: ${VIEW[a.composition.view]}, ${HEIGHT[a.composition.height]}.`
        : '';
  }
}

/** The `reference_guidance` section: the fixed rule plus one line per usable reference. */
export function referenceGuidanceV4(f: CompilerFragmentsV4, spec: GenerationSpec): string {
  const refs = usableReferences(spec);
  if (refs.length === 0) return '';
  const lines = refs
    .map((r) => referenceLine(r.role, r.analysis, spec.preservation))
    .filter(Boolean);
  if (lines.length === 0) return '';
  return [f['references.rules'], ...lines].join(' ');
}

/** The references sent as pictures, in role order, capped by what the adapter takes. */
export function referenceImageRoles(
  spec: GenerationSpec,
  features: ProviderFeatures,
  productCount: number,
): ImageRole[] {
  if (features.trains_on_inputs || features.max_refs <= 0) return [];
  const room = Math.max(0, features.max_refs - productCount);
  return usableReferences(spec)
    .filter((r) => r.as_image === true && roleApplies(r.role, spec.preservation))
    .slice(0, room)
    .map((r) => `reference_${r.role}` as ImageRole);
}

/** v3's provider format plus a sentence naming each inspiration picture by position and role. */
export function providerFormatV4(
  f: CompilerFragmentsV4,
  provider: string,
  features: ProviderFeatures,
  productCount: number,
  mode: PreservationMode,
  refRoles: readonly ImageRole[],
): string {
  const base = providerFormat(f, provider, features, productCount, mode);
  if (refRoles.length === 0) return base;
  const first = 2 + productCount;
  const named = refRoles.map((r, i) => {
    const role = r.replace('reference_', '') as ReferenceRole;
    return `image ${first + i} is inspiration for ${ROLE_WORD[role]} only`;
  });
  return `${base} Then ${named.join('; ')}.`;
}

export { REFERENCE_ROLE_ORDER };
