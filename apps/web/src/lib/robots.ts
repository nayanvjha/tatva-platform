/**
 * robots.txt for the public host (SEO-008, D-P8-32). While PUBLIC_INDEXING is off (staging, and
 * production until launch) every crawler is turned away. When it is on, the SEO-008 rules apply,
 * with separate groups that turn away the AI-training crawlers.
 */
export const AI_CRAWLERS = ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended'] as const;

// G-03 (TD-34): no `/discover` routes exist on the web, so none are listed. The member shell paths
// (`/home`, `/projects`, `/library`, `/notifications`, `/account`) are disallowed and never indexed.
export const DISALLOWED = [
  '/professionals/*/enquire',
  '/professionals/*/consult',
  '/api/',
  '/home',
  '/projects',
  '/library',
  '/pro$',
  '/pro/',
  '/messages',
  '/consultations',
  '/updates',
  '/following',
  '/saved',
  '/account',
  '/notifications',
  '/onboarding',
  '/sign-in',
  '/welcome',
  '/help',
  '/suspended',
  '/maintenance',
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
