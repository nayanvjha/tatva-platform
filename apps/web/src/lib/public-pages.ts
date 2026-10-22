import {
  isReservedSlug,
  PortfolioProjectPublic,
  ProfessionalProfile,
  PublicSlug,
} from '@tatva/contracts';
import { headers } from 'next/headers';
import { cache } from 'react';
import { publicRead, type PublicRead } from './public-api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One read per request, shared by `generateMetadata` and the page (React `cache`). */
export const loadProfile = cache(async (slug: string): Promise<PublicRead<ProfessionalProfile>> =>
  PublicSlug.safeParse(slug).success && !isReservedSlug(slug)
    ? publicRead(`/professionals/${slug}`, ProfessionalProfile)
    : { kind: 'gone' },
);

export const loadProject = cache(async (id: string): Promise<PublicRead<PortfolioProjectPublic>> =>
  UUID.test(id)
    ? publicRead(`/portfolio-projects/${id}`, PortfolioProjectPublic)
    : { kind: 'gone' },
);

/**
 * A desktop computer cannot open a phone app, so the action card says so instead (WEB-PROFILE
 * "Action card, desktop computer"). Read from the User-Agent; anything unknown is a phone.
 */
export async function isDesktop(): Promise<boolean> {
  const ua = (await headers()).get('user-agent') ?? '';
  return /Windows NT|Macintosh|X11|CrOS/.test(ua) && !/Mobi|Android|iPhone|iPad/.test(ua);
}

export async function cspNonce(): Promise<string | undefined> {
  return (await headers()).get('x-nonce') ?? undefined;
}
