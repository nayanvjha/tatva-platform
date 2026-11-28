/*
 * T2 material samples (D-T2-06): one shared sample picture per material card (25 of the 28) in
 * `MATERIAL_CARDS` (packages/core design-knowledge), made once with the product's own image model
 * on 27 Nov 2026 and bundled with the app (512 px JPEG each), so they cost nothing to serve, work
 * offline and are never made per design. Each is a flat texture swatch, not a real product: the
 * screens label it "Illustrative sample, made with Tatva AI". No server or contract change.
 */

import { MATERIAL_CARDS, materialCardFor, type MaterialCard } from '@tatva/core';
import ash from '../../../assets/materials/ash.jpg';
import bamboo from '../../../assets/materials/bamboo.jpg';
import birch from '../../../assets/materials/birch.jpg';
import brass from '../../../assets/materials/brass.jpg';
import cane from '../../../assets/materials/cane.jpg';
import ceramic from '../../../assets/materials/ceramic.jpg';
import concrete from '../../../assets/materials/concrete.jpg';
import cotton from '../../../assets/materials/cotton.jpg';
import granite from '../../../assets/materials/granite.jpg';
import jute from '../../../assets/materials/jute.jpg';
import laminate from '../../../assets/materials/laminate.jpg';
import leather from '../../../assets/materials/leather.jpg';
import limestone from '../../../assets/materials/limestone.jpg';
import linen from '../../../assets/materials/linen.jpg';
import marble from '../../../assets/materials/marble.jpg';
import oak from '../../../assets/materials/oak.jpg';
import plaster from '../../../assets/materials/plaster.jpg';
import sheesham from '../../../assets/materials/sheesham.jpg';
import stone from '../../../assets/materials/stone.jpg';
import teak from '../../../assets/materials/teak.jpg';
import terracotta from '../../../assets/materials/terracotta.jpg';
import terrazzo from '../../../assets/materials/terrazzo.jpg';
import velvet from '../../../assets/materials/velvet.jpg';
import veneer from '../../../assets/materials/veneer.jpg';
import walnut from '../../../assets/materials/walnut.jpg';

/**
 * The bundled picture for each card slug (Metro asset ids). Wool, glass and black metal (`iron`)
 * have none: the image model declined both tries for each, so their lines show no picture.
 */
export const MATERIAL_SAMPLES: Readonly<Record<string, number>> = {
  oak,
  teak,
  walnut,
  cane,
  brass,
  marble,
  granite,
  terracotta,
  terrazzo,
  concrete,
  laminate,
  birch,
  ash,
  sheesham,
  linen,
  cotton,
  jute,
  velvet,
  leather,
  ceramic,
  limestone,
  stone,
  plaster,
  bamboo,
  veneer,
};

export interface MaterialSampleMatch {
  slug: string;
  card: MaterialCard;
  asset: number;
}

function withAsset(slug: string, card: MaterialCard): MaterialSampleMatch | null {
  const asset = MATERIAL_SAMPLES[slug];
  return asset === undefined ? null : { slug, card, asset };
}

/**
 * The sample for a design report's material line: the same rule as the api's `cardFor`
 * (workspace-moodboard.service.ts) and core `materialCardFor`, the card name or slug as a whole
 * word, first card in card order. Null when no card matches.
 */
export function materialSampleFor(text: string): MaterialSampleMatch | null {
  const hit = materialCardFor(text);
  return hit ? withAsset(hit.slug, hit.card) : null;
}

const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The sample for a made-with-AI moodboard note: the note starts with a card's name as a whole
 * word ("Oak, matte or oiled: ..."), or carries the card line the moodboard writes after the
 * concept's own words ("Light oak veneer. Oak, matte or oiled: ..."). Null otherwise, so a
 * person's own note or a palette note never gets a picture.
 */
export function materialSampleForNote(text: string): MaterialSampleMatch | null {
  const t = text.trim().toLowerCase();
  for (const [slug, card] of Object.entries(MATERIAL_CARDS)) {
    const name = escape(card.name.toLowerCase());
    const line = `\\b${name}, ${escape(card.finish.toLowerCase())}:`;
    if (new RegExp(`^${name}\\b`).test(t) || new RegExp(line).test(t)) return withAsset(slug, card);
  }
  return null;
}
