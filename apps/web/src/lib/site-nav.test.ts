import { FEATURE_FLAGS, type AppFeatures } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { siteFeaturesFrom, type SiteFeatures } from './site-features';
import { footerItems, homeChoices, memberModules, navItems, signInItem } from './site-nav';

/** G-03 tasks 4 to 7: the navigation shows only live features; an off one is absent. */
const flags = (on: string[]): AppFeatures => ({
  flags: Object.fromEntries(
    FEATURE_FLAGS.map((f) => [f.id, { state: on.includes(f.id) ? 'on' : 'off', missing: [] }]),
  ),
});

const ALL_ON: SiteFeatures = {
  ideas: true,
  products: true,
  productSearch: true,
  plan: true,
  redesign: true,
  signIn: true,
  memberShell: true,
  editorial: false,
  flagsRead: true,
  canvas: false,
  projectSpine: false,
  collections: false,
};
const ALL_OFF: SiteFeatures = {
  ideas: false,
  products: false,
  productSearch: false,
  plan: false,
  redesign: false,
  signIn: false,
  memberShell: false,
  editorial: false,
  flagsRead: false,
  canvas: false,
  projectSpine: false,
  collections: false,
};

describe('site features from the flags route and this server (G-03)', () => {
  it('reads every flagged feature as off when the flags cannot be read', () => {
    expect(siteFeaturesFrom(null, { APP_ENV: 'production' })).toEqual(ALL_OFF);
  });

  it('follows the API flags and the web switches', () => {
    const f = siteFeaturesFrom(
      flags(['inspiration_feed', 'catalogue', 'ai_workspace', 'web_member_shell']),
      { APP_ENV: 'production', PLAN_STUDIO: 'on', WEB_MEMBER_SIGNIN: 'on' },
    );
    expect(f).toEqual({ ...ALL_ON, productSearch: false });
  });

  it('keeps the member shell and Tatva AI Redesign off without web sign-in', () => {
    const f = siteFeaturesFrom(flags(['ai_workspace', 'web_member_shell']), {
      APP_ENV: 'production',
    });
    expect(f.memberShell).toBe(false);
    expect(f.redesign).toBe(false);
    expect(f.signIn).toBe(false);
  });
});

describe('header, home choices and member rail (G-03)', () => {
  it('links only to live features, Professionals and Help always', () => {
    expect(navItems(ALL_OFF).map((i) => i.key)).toEqual(['professionals', 'help']);
    expect(navItems(ALL_ON).map((i) => i.key)).toEqual([
      'ideas',
      'products',
      'plan_studio',
      'professionals',
      'help',
    ]);
  });

  it('drops each switched-off feature without greying it', () => {
    for (const k of ['ideas', 'products', 'plan'] as const) {
      const keys = navItems({ ...ALL_ON, [k]: false }).map((i) => i.href);
      const gone = { ideas: '/ideas', products: '/products', plan: '/studio/plan' }[k];
      expect(keys).not.toContain(gone);
    }
  });

  it('shows Sign in only with web sign-in', () => {
    expect(signInItem(ALL_OFF)).toBeNull();
    expect(signInItem(ALL_ON)?.href).toBe('/sign-in');
  });

  it('home choices reflow to the live ones and never include the phone-only room designer', () => {
    expect(homeChoices(ALL_ON).map((c) => c.key)).toEqual([
      'redesign',
      'plan_studio',
      'ideas',
      'products',
      'professionals',
    ]);
    expect(homeChoices(ALL_OFF).map((c) => c.key)).toEqual(['professionals']);
  });

  it('every link is a site path (no placeholder)', () => {
    for (const i of [...navItems(ALL_ON), ...homeChoices(ALL_ON), ...memberModules(ALL_ON)])
      expect(i.href).toMatch(/^\/[a-z]/);
  });

  it('member modules list only live tools', () => {
    expect(memberModules(ALL_OFF)).toEqual([]);
    expect(memberModules({ ...ALL_OFF, plan: true }).map((m) => m.key)).toEqual(['plan_studio']);
  });
});

describe('editorial website links (G-04)', () => {
  it('adds Studio and Pricing to the header, and How Tatva works, Tatva AI and Search to the footer, only when on', () => {
    expect(navItems(ALL_ON).map((i) => i.href)).not.toContain('/pricing');
    const on = { ...ALL_ON, editorial: true };
    expect(navItems(on).map((i) => i.key)).toEqual([
      'ideas',
      'products',
      'studio_page',
      'plan_studio',
      'professionals',
      'pricing',
      'help',
    ]);
    expect(
      footerItems(on)
        .map((i) => i.href)
        .slice(-3),
    ).toEqual(['/product', '/ai', '/search']);
    expect(footerItems(ALL_ON).map((i) => i.href)).not.toContain('/product');
  });

  it('reads the editorial switch from the flags route, off when unread', () => {
    expect(siteFeaturesFrom(flags(['site_editorial']), {}).editorial).toBe(true);
    expect(siteFeaturesFrom(null, {}).editorial).toBe(false);
    // `/canvas` follows `canvas_web` (in the registry since G-13): on with it, off without it.
    expect(siteFeaturesFrom(flags(FEATURE_FLAGS.map((f) => f.id)), {}).canvas).toBe(true);
    expect(siteFeaturesFrom(flags(['site_editorial']), {}).canvas).toBe(false);
  });
});
