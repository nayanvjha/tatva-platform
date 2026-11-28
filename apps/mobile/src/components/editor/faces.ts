import type { BoardItem, PublicImage } from '@tatva/contracts';
import { pageSize, positionPhrase, type CanvasDoc, type Placement } from '@tatva/core';
import { KIND_WORD } from './copy';

/**
 * What a canvas face needs from a placement and its board item (B-04, B-07, list view): the
 * name, the kind word, whether it carries the AI tag, and the image aspect. Kept apart from the
 * components so list view, screen reader names and the faces agree word for word.
 */
export interface FaceInfo {
  name: string;
  kind: string;
  /** "Tatva AI design", "Note", "Text"... (list rows, screen readers). */
  kindWord: string;
  isAi: boolean;
  /** The item's source is gone (Canvas rule 3), so the face is a placeholder. */
  gone: boolean;
  image: PublicImage | null;
  /** Width over height of the whole source image (before crop). */
  aspect: number;
  item: BoardItem | null;
}

const IMAGE_KINDS = new Set(['idea', 'product', 'ai_design', 'own_photo']);

export function isImageKind(kind: string): boolean {
  return IMAGE_KINDS.has(kind);
}

export function itemName(item: BoardItem): string {
  switch (item.kind) {
    case 'note':
      return item.note_text ?? '';
    case 'colour_swatch':
    case 'material_swatch':
      return item.swatch?.name ?? '';
    default:
      return item.snapshot.title ?? item.idea?.image.alt ?? '';
  }
}

export function itemAspect(item: BoardItem | null): number {
  if (!item) return 1;
  if (!isImageKind(item.kind)) return 1;
  const img = item.idea?.image;
  if (img?.width && img.height) return img.width / img.height;
  if (item.snapshot.w && item.snapshot.h) return item.snapshot.w / item.snapshot.h;
  return 4 / 3;
}

export function faceInfo(p: Placement, items: ReadonlyMap<string, BoardItem>): FaceInfo {
  if (p.kind === 'label') {
    return {
      name: p.text,
      kind: 'label',
      kindWord: KIND_WORD.label!,
      isAi: false,
      gone: false,
      image: null,
      aspect: p.w / Math.max(p.h, 1),
      item: null,
    };
  }
  const item = items.get(p.item_id) ?? null;
  const kind = item?.kind ?? 'idea';
  return {
    name: item ? itemName(item) : '',
    kind,
    kindWord: KIND_WORD[kind] ?? KIND_WORD.idea!,
    isAi: kind === 'ai_design',
    // T2-3b: an AI picture never carries `idea` (it is private); it is gone only when deleted.
    gone: !item || item.state !== 'ok' || (isImageKind(kind) && kind !== 'ai_design' && !item.idea),
    image: item?.idea?.image ?? null,
    aspect: itemAspect(item),
    item,
  };
}

/** "Top right of the page, 274 by 244, layer 2 of 8" (prompt 62.1 list view and screen reader). */
export function positionSummary(p: Placement, doc: CanvasDoc): string {
  const layer = doc.placements.findIndex((q) => q.id === p.id) + 1;
  return `${positionPhrase(p, doc.orientation)}, ${Math.round(p.w)} by ${Math.round(p.h)}, layer ${layer} of ${doc.placements.length}`;
}

/** "Tatva AI design, Warm minimal concept, Made with Tatva AI. Top right of the page, 274 by 244, layer 2 of 8." */
export function accessibleName(
  p: Placement,
  doc: CanvasDoc,
  items: ReadonlyMap<string, BoardItem>,
): string {
  const f = faceInfo(p, items);
  const name = f.gone ? 'No longer available on Tatva' : f.name;
  return `${f.kindWord}, ${name}${f.isAi ? ', Made with Tatva AI' : ''}. ${positionSummary(p, doc)}.`;
}

/** "Page, portrait, ivory, 8 items" (prompt 62.1). */
export function pageName(doc: CanvasDoc): string {
  const n = doc.placements.length;
  return `Page, ${doc.orientation}, ${doc.background}, ${n} ${n === 1 ? 'item' : 'items'}`;
}

/** Page size in points at a scale. */
export function pagePoints(doc: CanvasDoc, scale: number): { w: number; h: number } {
  const page = pageSize(doc.orientation);
  return { w: page.w * scale, h: page.h * scale };
}
