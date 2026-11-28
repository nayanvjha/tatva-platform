import type { IconName } from '@tatva/icons/web';
import type { SiteFeatures } from './site-features';

/**
 * G-03 tasks 4 to 6: the public navigation, footer and home choices as data, so a test can prove
 * that a switched-off feature is absent (never greyed) and every item leads to a working page.
 * Keys are the `site_nav_clicked` item names (events.ts).
 */
export type NavKey =
  | 'home'
  | 'ideas'
  | 'products'
  | 'professionals'
  | 'plan_studio'
  | 'redesign'
  | 'help'
  | 'sign_in'
  | 'start_designing'
  | 'projects'
  | 'library'
  | 'notifications'
  | 'account'
  // G-04: editorial website pages (only while `site_editorial` is on).
  | 'studio_page'
  | 'product'
  | 'ai'
  | 'pricing'
  | 'search'
  // G-07
  | 'collections';

export interface NavItem {
  key: NavKey;
  label: string;
  href: string;
}

/** The one primary action: the six choices on the home page. */
export const START_DESIGNING: NavItem = {
  key: 'start_designing',
  label: 'Start designing',
  href: '/#start',
};

/**
 * Header links in order: only live destinations. Professionals and Help are always live. G-04: the
 * editorial pages Studio and Pricing join while `site_editorial` is on.
 */
export function navItems(f: SiteFeatures): NavItem[] {
  const items: (NavItem | false)[] = [
    f.ideas && { key: 'ideas', label: 'Ideas', href: '/ideas' },
    f.collections && { key: 'collections', label: 'Collections', href: '/collections' },
    f.products && { key: 'products', label: 'Products', href: '/products' },
    f.editorial && { key: 'studio_page', label: 'Studio', href: '/studio' },
    f.plan && { key: 'plan_studio', label: 'Plan a house', href: '/studio/plan' },
    { key: 'professionals', label: 'Professionals', href: '/professionals' },
    f.editorial && { key: 'pricing', label: 'Pricing', href: '/pricing' },
    { key: 'help', label: 'Help', href: '/help' },
  ];
  return items.filter((x): x is NavItem => Boolean(x));
}

/** G-04: the footer's product links: the header's, then How Tatva works, AI and Search. */
export function footerItems(f: SiteFeatures): NavItem[] {
  const extra: (NavItem | false)[] = [
    f.editorial && { key: 'product', label: 'How Tatva works', href: '/product' },
    f.editorial && { key: 'ai', label: 'How Tatva AI works', href: '/ai' },
    f.editorial && { key: 'search', label: 'Search', href: '/search' },
  ];
  return [...navItems(f), ...extra.filter((x): x is NavItem => Boolean(x))];
}

/** Sign in, only where the web has member sign-in (`WEB_MEMBER_SIGNIN=on`). */
export function signInItem(f: SiteFeatures): NavItem | null {
  return f.signIn ? { key: 'sign_in', label: 'Sign in', href: '/sign-in' } : null;
}

export interface HomeChoice extends NavItem {
  body: string;
  icon: IconName;
}

/**
 * Spec 002 section 3.1: the six choices, each a working flow; a switched-off one is absent and the
 * rest reflow. "Design a room from scratch" opens the phone's room designer and has no web page
 * yet, so it is absent on the web.
 */
export function homeChoices(f: SiteFeatures): HomeChoice[] {
  const all: (HomeChoice | false)[] = [
    f.redesign && {
      key: 'redesign',
      label: 'Redesign a room I have',
      body: 'Start from a photo of your room.',
      href: '/studio/ai/workspace',
      icon: 'camera',
    },
    f.plan && {
      key: 'plan_studio',
      label: 'Plan a new house',
      body: 'Draw rooms on your plot and check them.',
      href: '/studio/plan',
      icon: 'plan-view',
    },
    f.ideas && {
      key: 'ideas',
      label: 'Find ideas',
      body: 'Rooms by verified professionals.',
      href: '/ideas',
      icon: 'gallery',
    },
    f.products && {
      key: 'products',
      label: 'Find products',
      body: 'Furniture and finishes from suppliers.',
      href: '/products',
      icon: 'shop',
    },
    {
      key: 'professionals',
      label: 'Find a professional',
      body: 'People whose documents Tatva has checked.',
      href: '/professionals',
      icon: 'verified',
    },
  ];
  return all.filter((x): x is HomeChoice => Boolean(x));
}

/** The member shell's own places (06_APPLICATION section 3.1). */
export const MEMBER_ITEMS: readonly (NavItem & { icon: IconName })[] = [
  { key: 'home', label: 'Home', href: '/home', icon: 'home' },
  { key: 'projects', label: 'Projects', href: '/projects', icon: 'project' },
  { key: 'library', label: 'Library', href: '/library', icon: 'library' },
  { key: 'notifications', label: 'Notifications', href: '/notifications', icon: 'notifications' },
  { key: 'account', label: 'Account', href: '/account', icon: 'account' },
];

/** Module launchers in the member rail: only live ones. */
export function memberModules(f: SiteFeatures): (NavItem & { icon: IconName })[] {
  const all: ((NavItem & { icon: IconName }) | false)[] = [
    f.ideas && { key: 'ideas', label: 'Ideas', href: '/ideas', icon: 'gallery' },
    f.products && { key: 'products', label: 'Products', href: '/products', icon: 'shop' },
    f.redesign && {
      key: 'redesign',
      label: 'Tatva AI Redesign',
      href: '/studio/ai/workspace',
      icon: 'ai',
    },
    f.plan && { key: 'plan_studio', label: 'Plans', href: '/studio/plan', icon: 'plan-view' },
  ];
  return all.filter((x): x is NavItem & { icon: IconName } => Boolean(x));
}
