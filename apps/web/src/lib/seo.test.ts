import { createHmac } from 'node:crypto';
import type { PortfolioProjectPublic, ProfessionalProfile } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { SAMPLE_IMAGES, SAMPLE_PROFILE } from '../components/public/samples';
import { canonicalPath, internalPath } from './hosts';
import { forwardSignature, publicOrigin, storeLinks, visitorIp } from './public-api';
import { publicRobots } from './robots';
import {
  cutAtWord,
  jsonLdProblems,
  monthYear,
  pageTitle,
  profileDescription,
  profileGraph,
  profileTitle,
  projectDescription,
  projectGraph,
  projectTitle,
  serializeJsonLd,
  shareImage,
  type Graph,
} from './seo';
import { sitemapIndexXml, urlsetXml } from './sitemap';

const ORIGIN = 'https://app.tatva.example';
const ref = (n: number, name: string) => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
});
// SEO-003 acceptance: "Sharma Design Studio", Carpenters, verified March 2026, 4 projects, 4 areas, 12 years.
const SHARMA: ProfessionalProfile = {
  ...SAMPLE_PROFILE,
  slug: 'sharma-design-studio',
  display_name: 'Ravi Sharma',
  business_name: 'Sharma Design Studio',
  primary_category: ref(1, 'Carpenters'),
  categories: [ref(1, 'Carpenters')],
  localities: ['DLF Phase 1', 'Sector 54', 'Sector 56', 'Golf Course Road'].map((n, i) =>
    ref(10 + i, n),
  ),
  years_experience: 12,
  verification: { ...SAMPLE_PROFILE.verification, verified_at: '2026-03-10T05:30:00.000Z' },
  projects: Array.from({ length: 4 }, (_, i) => ({
    ...SAMPLE_PROFILE.projects[0]!,
    id: ref(30 + i, 'p').id,
  })),
  cover: {
    file_id: ref(40, 'f').id,
    url: 'https://signed/x',
    width: 2048,
    height: 1536,
    alt: 'Work by Ravi Sharma',
  },
};
const PROJECT: PortfolioProjectPublic = {
  id: ref(50, 'p').id,
  title: 'Compact modular kitchen for a 3 BHK',
  room_type: 'kitchen',
  locality: ref(11, 'Sector 54'),
  year: 2025,
  description: 'A long free text that never reaches structured data.',
  ai_edited: false,
  first_published_at: '2026-03-10T05:30:00.000Z',
  professional: {
    id: SHARMA.id,
    slug: SHARMA.slug,
    display_name: 'Ravi Sharma',
    primary_category: ref(1, 'Carpenters'),
  },
  images: SAMPLE_IMAGES.slice(0, 2),
  cover_image_id: SAMPLE_IMAGES[0]!.id,
  viewer: null,
  is_sample: false,
};

describe('titles and descriptions (SEO-003)', () => {
  it('builds the profile title and the acceptance description', () => {
    expect(profileTitle(SHARMA)).toBe('Sharma Design Studio: Carpenters in Gurugram | Tatva');
    expect(profileDescription(SHARMA)).toBe(
      'Verified by Tatva in March 2026. 4 published projects. Serves DLF Phase 1, Sector 54, Sector 56, and more. 12 years of experience.',
    );
  });
  it('leaves out missing parts, never zero', () => {
    const d = profileDescription({
      ...SHARMA,
      years_experience: null,
      projects: [],
      localities: [],
    });
    expect(d).toBe('Verified by Tatva in March 2026.');
  });
  it('drops the suffix past 60 characters, then cuts at a word', () => {
    expect(pageTitle('Short')).toBe('Short | Tatva');
    const long = pageTitle(
      'A very long business name that keeps going: Interior Designer in Gurugram',
    );
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).not.toContain('| Tatva');
    expect(long.endsWith('…')).toBe(true);
    expect(cutAtWord('one two three', 8)).toBe('one two…');
  });
  it('builds the project title and description', () => {
    expect(projectTitle(PROJECT)).toBe(
      'Compact modular kitchen for a 3 BHK by Ravi Sharma | Tatva',
    );
    expect(projectDescription(PROJECT)).toBe(
      'Kitchen project in Sector 54, 2025, by Ravi Sharma, a professional verified by Tatva.',
    );
    expect(projectDescription({ ...PROJECT, room_type: null, locality: null, year: null })).toBe(
      'Project, by Ravi Sharma, a professional verified by Tatva.',
    );
  });
  it('names months in full, India time', () => {
    expect(monthYear('2026-08-31T20:00:00.000Z')).toBe('September 2026');
  });
});

describe('share image (SEO-004)', () => {
  it('uses the stable public image route with its size, else the brand image', () => {
    expect(shareImage(ORIGIN, SHARMA.cover)).toEqual({
      url: `${ORIGIN}/images/${SHARMA.cover!.file_id}/display`,
      width: 2048,
      height: 1536,
      alt: 'Work by Ravi Sharma',
    });
    expect(shareImage(ORIGIN, null)).toEqual({
      url: `${ORIGIN}/brand/tatva-share.png`,
      width: 1200,
      height: 630,
      alt: 'Tatva',
    });
    expect(shareImage(ORIGIN, { ...SHARMA.cover!, width: null }).url).toContain('tatva-share');
  });
});

describe('structured data (SEO-006)', () => {
  it('profile: one ProfessionalService of held facts, nothing forbidden', () => {
    const g = profileGraph(ORIGIN, SHARMA);
    expect(jsonLdProblems(g)).toEqual([]);
    expect(g['@graph']).toHaveLength(1);
    expect(g['@graph'][0]).toEqual({
      '@type': 'ProfessionalService',
      '@id': `${ORIGIN}/professionals/sharma-design-studio#business`,
      name: 'Sharma Design Studio',
      url: `${ORIGIN}/professionals/sharma-design-studio`,
      areaServed: SHARMA.localities.map((l) => ({ '@type': 'Place', name: `${l.name}, Gurugram` })),
      knowsAbout: ['Carpenters'],
      image: `${ORIGIN}/images/${SHARMA.cover!.file_id}/display`,
    });
    expect(JSON.stringify(g)).not.toMatch(/telephone|email|aggregateRating|calm, practical/);
  });
  it('project: CreativeWork by the business and a breadcrumb, no description', () => {
    const g = projectGraph(ORIGIN, PROJECT);
    expect(jsonLdProblems(g)).toEqual([]);
    expect(g['@graph'].map((n) => n['@type'])).toEqual(['CreativeWork', 'BreadcrumbList']);
    expect(JSON.stringify(g)).not.toContain('free text');
  });
  it('the allow-list fails on a rating, an unknown type or a forbidden property (D-P8-43)', () => {
    const bad: Graph = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'ProfessionalService',
          name: 'x',
          aggregateRating: { '@type': 'AggregateRating' },
        },
        // G-04 allows Organization (homepage, 05_WEBSITE 9.2) but never its contact fields.
        { '@type': 'Organization', name: 'y', telephone: '1' },
        { '@type': 'LocalBusiness', name: 'z' },
      ],
    };
    expect(jsonLdProblems(bad)).toEqual([
      '@graph[0].aggregateRating',
      '@graph[0].aggregateRating: type AggregateRating',
      '@graph[1].telephone',
      '@graph[2]: type LocalBusiness',
    ]);
  });
  it('escapes < so the JSON can never close its script tag', () => {
    const g = profileGraph(ORIGIN, { ...SHARMA, business_name: '</script><b>x' });
    expect(serializeJsonLd(g)).not.toContain('</script>');
  });
});

describe('robots, sitemaps and canonical paths (SEO-005, 007, 008)', () => {
  it('turns every crawler away while indexing is off', () => {
    expect(publicRobots(false, ORIGIN)).toBe('User-agent: *\nDisallow: /\n');
  });
  it('lists the SEO-008 rules, Tatva AI groups and the sitemap when on', () => {
    const r = publicRobots(true, ORIGIN);
    expect(r).toContain('Allow: /professionals/');
    // G-03 (TD-34): no /discover route exists, so it is neither allowed nor disallowed.
    expect(r).not.toContain('/discover');
    expect(r).toContain('Disallow: /projects');
    // G-04: only real routes; help is an indexable guide and search answers noindex, follow.
    expect(r).toContain('Disallow: /welcome');
    expect(r).not.toContain('Disallow: /messages');
    expect(r).not.toContain('Disallow: /help');
    expect(r).not.toContain('Disallow: /search');
    expect(r).not.toMatch(/Disallow: \/studio$/m);
    for (const bot of ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended'])
      expect(r).toContain(`User-agent: ${bot}\nDisallow: /`);
    expect(r.trim().endsWith(`Sitemap: ${ORIGIN}/sitemap.xml`)).toBe(true);
  });
  it('builds the index and a urlset with lastmod and nothing invented', () => {
    expect(sitemapIndexXml(ORIGIN)).toContain(`<loc>${ORIGIN}/sitemap-projects.xml</loc>`);
    const x = urlsetXml(ORIGIN, [
      { path: '/professionals/a&b', lastmod: '2026-10-01T00:00:00.000Z' },
    ]);
    expect(x).toContain(
      `<loc>${ORIGIN}/professionals/a&amp;b</loc><lastmod>2026-10-01T00:00:00.000Z</lastmod>`,
    );
    expect(x).not.toMatch(/priority|changefreq/);
    expect(urlsetXml(ORIGIN, [])).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>',
    );
  });
  it('maps public sitemap files to their route and canonicalises paths', () => {
    expect(internalPath('public', '/sitemap-professionals.xml')).toBe(
      '/site/sitemaps/professionals',
    );
    expect(internalPath('admin', '/sitemap-professionals.xml')).toBe(
      '/console/sitemap-professionals.xml',
    );
    expect(canonicalPath('/Professionals/Sharma-Design-Studio/')).toBe(
      '/professionals/sharma-design-studio',
    );
    expect(canonicalPath('/professionals/x')).toBeNull();
    expect(canonicalPath('/')).toBeNull();
    expect(canonicalPath('/Kit/', false)).toBe('/Kit');
  });
});

describe('server reads', () => {
  it('signs the visitor address as the API checks it (D-P8-24)', () => {
    const key = Buffer.alloc(32, 7);
    expect(forwardSignature(key, '203.0.113.9', 29_000_000)).toBe(
      createHmac('sha256', key).update('203.0.113.9|29000000').digest('base64url'),
    );
    expect(visitorIp(new Headers({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' }))).toBe(
      '203.0.113.9',
    );
    expect(visitorIp(new Headers({ 'x-forwarded-for': 'not an ip' }))).toBeNull();
  });
  it('knows its own origin and hides store links that do not exist', () => {
    expect(publicOrigin({ PUBLIC_HOST: 'app.tatva.example', APP_ENV: 'production' })).toBe(
      'https://app.tatva.example',
    );
    expect(publicOrigin({ PUBLIC_HOST: 'localhost:3000', APP_ENV: 'test' })).toBe(
      'http://localhost:3000',
    );
    expect(publicOrigin({ PUBLIC_WEB_URL: 'https://tatva.example/' })).toBe(
      'https://tatva.example',
    );
    expect(storeLinks({})).toEqual({ appStore: null, googlePlay: null });
  });
});
