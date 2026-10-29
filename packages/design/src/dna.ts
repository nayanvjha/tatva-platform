import type { DesignDna, RoomType } from '@tatva/contracts';

/**
 * Design DNA for an Idea (master prompt §4.3), built only from what is known: styles and room
 * the verified professional chose, material tags the professional or staff confirmed, and
 * dominant colours computed from the photo's pixels. Dimensions are always unknown: a photo
 * does not give reliable absolute sizes (master prompt §6 stage 2), so none are inferred.
 */
export interface DnaInput {
  idea_id: string;
  styles: string[];
  room_type: RoomType | null;
  confirmed_material_tags: string[];
  dominant_hex: string[];
  professional_name: string;
  professional_slug: string;
}

export function buildDesignDna(input: DnaInput): DesignDna {
  return {
    idea_id: input.idea_id,
    styles: {
      values: input.styles,
      basis: input.styles.length ? 'professional_tagged' : 'unknown',
    },
    room: { value: input.room_type, basis: input.room_type ? 'professional_tagged' : 'unknown' },
    materials: {
      values: input.confirmed_material_tags,
      basis: input.confirmed_material_tags.length ? 'professional_tagged' : 'unknown',
    },
    palette: {
      values: input.dominant_hex,
      basis: input.dominant_hex.length ? 'image_extracted' : 'unknown',
    },
    dimensions: { basis: 'unknown' },
    source: {
      kind: 'verified_professional_portfolio',
      professional_name: input.professional_name,
      professional_slug: input.professional_slug,
      usage: 'reference_only',
    },
  };
}

/** Fixed attribution wording: credited for the reference, never named as author (21/07 §8.1). */
export function attributionLine(professionalName: string): string {
  return `Inspired by a project by ${professionalName} on Tatva. This design is yours; ${professionalName} did not make it.`;
}
