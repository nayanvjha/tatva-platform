import {
  AppFeatures,
  IdeaDetail,
  IdeaList,
  InspirationBudgetBand,
  InspirationHomeType,
  InspirationRoomSize,
  RelatedIdeas,
} from '@tatva/contracts';
import type { WebBands } from '@/components/ideas/IdeasGrid';
import { publicRead } from './public-api';

/**
 * EC-I-10 (EC-007): the web Ideas pages read the public API as a guest. Whether Ideas is on comes
 * from the one flags route, `GET /app/features` (EC-003), so web and app agree.
 */
export async function ideasOn(): Promise<boolean> {
  const res = await publicRead('/app/features', AppFeatures);
  return res.kind === 'ok' && (res.data.flags.inspiration_feed?.state ?? 'off') !== 'off';
}

/** Tag filters from the address; anything unknown is dropped, never passed on. */
export function bandsFrom(sp: Record<string, string | string[] | undefined>): WebBands {
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
  const h = InspirationHomeType.safeParse(one(sp.home_type));
  const b = InspirationBudgetBand.safeParse(one(sp.budget));
  const r = InspirationRoomSize.safeParse(one(sp.room_size));
  return {
    ...(h.success ? { home_type: h.data } : {}),
    ...(b.success ? { budget: b.data } : {}),
    ...(r.success ? { room_size: r.data } : {}),
  };
}

export function feedPath(bands: WebBands, cursor: string | undefined): string {
  const p = new URLSearchParams({ limit: '24' });
  if (bands.home_type) p.set('home_type', bands.home_type);
  if (bands.budget) p.set('budget', bands.budget);
  if (bands.room_size) p.set('room_size', bands.room_size);
  if (cursor && cursor.length <= 2048) p.set('cursor', cursor);
  return `/ideas?${p.toString()}`;
}

export const readFeed = (bands: WebBands, cursor?: string) =>
  publicRead(feedPath(bands, cursor), IdeaList);
export const readIdea = (id: string) => publicRead(`/ideas/${encodeURIComponent(id)}`, IdeaDetail);
export const readRelated = (id: string) =>
  publicRead(`/ideas/${encodeURIComponent(id)}/related`, RelatedIdeas);
