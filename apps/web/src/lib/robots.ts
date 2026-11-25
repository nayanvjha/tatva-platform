/**
 * robots.txt for the public host (SEO-008, D-P8-32). While PUBLIC_INDEXING is off (staging, and
 * production until launch) every crawler is turned away. When it is on, the SEO-008 rules apply,
 * with separate groups that turn away the AI-training crawlers.
 */
export const AI_CRAWLERS = ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended'] as const;

// G-04: aligned to the routes that exist on the public host. The phone-only paths listed before
// (`/pro`, `/messages`, `/consultations`, `/updates`, `/following`, `/saved`, `/onboarding`,
// `/suspended`, `/maintenance`) and `/professionals/*/enquire` and `/consult` have no web page, so
// they are gone. `/help` is an indexable guide now, so it is no longer turned away. `/search` stays
// crawlable on purpose: it answers `noindex, follow`, which a crawler can only read if allowed.
export const DISALLOWED = [
  '/api/',
  '/home',
  '/projects',
  '/library',
  '/account',
  '/notifications',
  '/sign-in',
  '/welcome',
  '/shared/',
  '/rooms/',
  '/studio/plan',
  '/studio/ai',
  '/studio/wall',
  '/supplier',
  '/products/enquiries',
  '/images/',
] as const;

export function publicRobots(indexing: boolean, origin: string): string {
  if (!indexing) return 'User-agent: *\nDisallow: /\n';
  const lines = [
    'User-agent: *',
    'Allow: /professionals/',
    ...DISALLOWED.map((p) => `Disallow: ${p}`),
    '',
    ...AI_CRAWLERS.flatMap((bot) => [`User-agent: ${bot}`, 'Disallow: /', '']),
    `Sitemap: ${origin}/sitemap.xml`,
  ];
  return `${lines.join('\n')}\n`;
}

export const ADMIN_ROBOTS = 'User-agent: *\nDisallow: /\n';
