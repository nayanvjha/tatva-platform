import type { RoomReadingV3 } from '@tatva/contracts';
import { isSacredLabel } from './sacred';

/**
 * AIA-6 (compiler v9, edit e6): personal and sentimental items. Like sacred objects, a redesign or
 * an edit keeps them exactly where and as they are, in every mode, unless the member's own words
 * name one: photo walls and collages, family photos, posters and banners, certificates, children's
 * drawings, personal wall hangings and trophies. Matched on whole words. Plain "art" or "painting"
 * is not personal (a style may add art on bare walls); a religious picture is a sacred object.
 */
export const PERSONAL_RE =
  /\b(?:photos?|photographs?|photo ?walls?|collages?|photo ?frames?|picture ?frames?|frames? of (?:the )?family|family (?:photos?|pictures?|portraits?)|portraits?|posters?|banners?|certificates?|diplomas?|degrees? on the wall|drawings?(?! ?rooms?)|kids'? art|children'?s (?:art|drawings?)|wall ?hangings?|tapestr(?:y|ies)|trophies|trophy|medals?|awards?|mementos?|memorabilia|souvenirs?|keepsakes?)\b/i;

const norm = (s: string) => s.replace(/[_-]+/g, ' ').trim();

/** Whether a part name (a reading or segment label) is a personal or sentimental item. */
export function isPersonalLabel(label: string | null | undefined): boolean {
  if (!label) return false;
  const words = norm(label);
  return PERSONAL_RE.test(words) && !isSacredLabel(words);
}

/** Whether the member's own words name a personal or sentimental item. */
export function mentionsPersonal(words: string | null | undefined): boolean {
  return !!words && PERSONAL_RE.test(norm(words));
}

/**
 * The personal items a room reading saw, as plain words for the rule ("the photo collage", "the
 * wall hanging"), at most four. The reading has no list of its own for them, so they are taken
 * from every place it names objects: the furniture list, the features, what hides what, and the
 * relationships ("wall-hanging behind desk"). Sacred items are left to the sacred rule.
 */
export function personalFromReading(reading: RoomReadingV3 | null | undefined): string[] {
  if (!reading) return [];
  const out: string[] = [];
  const add = (slug: string | null | undefined) => {
    if (!slug || !isPersonalLabel(slug)) return;
    const w = `the ${norm(slug).toLowerCase()}`;
    if (!out.includes(w) && out.length < 4) out.push(w);
  };
  for (const f of reading.furniture) if (f.confidence.level !== 'low') add(f.category);
  for (const f of reading.features) if (f.confidence.level !== 'low') add(f.slug);
  for (const o of reading.occlusions) {
    add(o.what);
    add(o.hides);
  }
  for (const r of reading.relationships) {
    add(r.subject);
    add(r.object);
  }
  return out;
}
