import { AppFeatures } from '@tatva/contracts';
import { cache } from 'react';
import { publicRead } from './public-api';
import { memberSignInOn, webFlagOn } from './web-features';

/**
 * G-03: what the public navigation may link to, read once per request. The API's flags come from
 * the one flags route (`GET /app/features`, EC-003), so web and app agree; the web-only switches
 * (`PLAN_STUDIO`, `WEB_MEMBER_SIGNIN`) come from this server's environment. Any failure to read
 * the flags reads every flagged feature as off: a link is never shown to a page that may not work.
 */
export interface SiteFeatures {
  ideas: boolean;
  products: boolean;
  productSearch: boolean;
  plan: boolean;
  /** The AI Redesign workspace (web sign-in and `ai_workspace`). */
  redesign: boolean;
  signIn: boolean;
  /** The member shell: `web_member_shell` and web sign-in. */
  memberShell: boolean;
  /** G-04: the editorial website (`site_editorial`). */
  editorial: boolean;
  /** G-04: whether the flags could be read at all; feature-dependent sections hide when not. */
  flagsRead: boolean;
  /** G-07: the public collections pages (`design_collections`, not the Boards flag `collections`). */
  collections: boolean;
  /** G-04: the Canvas product page (`canvas_web`, G-13); false until that flag exists. */
  canvas: boolean;
  /** G-10: the project spine (`project_spine`): project assets, people and the library. */
  projectSpine: boolean;
}

export const readAppFeatures = cache(async (): Promise<AppFeatures | null> => {
  if (!process.env.API_INTERNAL_URL) return null;
  const res = await publicRead('/app/features', AppFeatures);
  return res.kind === 'ok' ? res.data : null;
});

export function siteFeaturesFrom(
  flags: AppFeatures | null,
  env: Record<string, string | undefined>,
): SiteFeatures {
  const on = (id: keyof AppFeatures['flags']) => (flags?.flags[id]?.state ?? 'off') !== 'off';
  const signIn = memberSignInOn(env);
  return {
    ideas: on('inspiration_feed'),
    products: on('catalogue'),
    productSearch: on('catalogue') && on('product_search'),
    plan: webFlagOn('plan_generation', env),
    redesign: signIn && on('ai_workspace'),
    signIn,
    memberShell: signIn && (flags?.flags.web_member_shell?.state ?? 'off') === 'on',
    editorial: (flags?.flags.site_editorial?.state ?? 'off') === 'on',
    flagsRead: flags !== null,
    collections:
      on('design_collections') && (flags?.flags.design_collections?.state ?? 'off') === 'on',
    // G-04: `/canvas` exists only once `features.canvas_web` exists (G-13) and is on. It is not
    // in the registry yet, so this is false and there is no page and no link.
    projectSpine: (flags?.flags.project_spine?.state ?? 'off') === 'on',
    canvas:
      (flags?.flags as Record<string, { state: string } | undefined> | undefined)?.canvas_web
        ?.state === 'on',
  };
}

export async function siteFeatures(): Promise<SiteFeatures> {
  return siteFeaturesFrom(await readAppFeatures(), process.env);
}
