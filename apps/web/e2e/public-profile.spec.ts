import { expect, test, type Page } from '@playwright/test';

// P8 phase 3.9: WEB-PROFILE, the project page, SEO tags, 404, redirects, robots and sitemaps on
// the production build against the stub API (e2e/stub-api.ts public routes).
const BASE = 'http://localhost:3000';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PROJECT = id(9501);
const PROFILE_PATH = '/professionals/rohit-bansal';
const PROJECT_PATH = `${PROFILE_PATH}/work/${PROJECT}`;

const meta = (page: Page, sel: string) => page.locator(sel).first().getAttribute('content');

test.describe('WEB-PROFILE (P8 phase 3.9)', () => {
  test('server-renders a verified profile with its tags, headers and one JSON-LD graph', async ({
    page,
  }) => {
    const res = await page.goto(`${BASE}${PROFILE_PATH}?utm_source=whatsapp`);
    expect(res?.status()).toBe(200);
    const h = res!.headers();
    expect(h['x-robots-tag']).toBe('noindex, nofollow');
    // Rendered per request and never stored by a shared cache (SEO-010 rule 5, D-P8-119).
    expect(h['cache-control']).toMatch(/private/);
    expect(h['cache-control']).toMatch(/no-store/);

    await expect(page).toHaveTitle('Studio Aangan: Interior Designer in Gurugram | Tatva');
    expect(await meta(page, 'meta[name="description"]')).toBe(
      'Verified by Tatva in September 2026. 1 published project. Serves Sushant Lok, DLF Phase 2, Golf Course Road. 12 years of experience.',
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${BASE}${PROFILE_PATH}`,
    );
    expect(await meta(page, 'meta[property="og:url"]')).toBe(`${BASE}${PROFILE_PATH}`);
    expect(await meta(page, 'meta[property="og:image"]')).toBe(
      `${BASE}/images/${id(9800)}/display`,
    );
    expect(await meta(page, 'meta[property="og:image:width"]')).toBe('2048');
    expect(await meta(page, 'meta[property="og:image:height"]')).toBe('1536');
    expect(await meta(page, 'meta[property="og:image:alt"]')).toContain('Work by Rohit Bansal');
    expect(await meta(page, 'meta[property="og:site_name"]')).toBe('Tatva');
    expect(await meta(page, 'meta[property="og:locale"]')).toBe('en_IN');
    expect(await meta(page, 'meta[name="twitter:card"]')).toBe('summary_large_image');

    const graphs = await page.locator('script[type="application/ld+json"]').allTextContents();
    expect(graphs).toHaveLength(1);
    const graph = JSON.parse(graphs[0]!) as { '@graph': { '@type': string }[] };
    expect(graph['@graph'].map((n) => n['@type'])).toEqual(['ProfessionalService']);
    expect(graphs[0]).not.toMatch(/aggregateRating|telephone|email|priceRange|calm, practical/);

    await expect(page.getByRole('heading', { level: 1, name: 'Rohit Bansal' })).toBeVisible();
    await expect(
      page.getByRole('link', {
        name: 'Verified by Tatva: identity and business checked, Sep 2026',
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Compact modular kitchen for a 3 BHK/ }),
    ).toHaveAttribute('href', PROJECT_PATH);
    await expect(page.getByRole('heading', { name: 'What Tatva verified' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Contact in the app' })).toBeVisible();
    await expect(page.getByText(/\+91|₹|rating/i)).toHaveCount(0);
  });

  test('the action fits the device: a phone opens the app, a computer is told to use a phone', async ({
    page,
  }, info) => {
    await page.goto(`${BASE}${PROFILE_PATH}`);
    if (info.project.name === 'mobile') {
      const bar = page.getByRole('complementary', { name: 'Open in the app' });
      await expect(bar).toBeVisible();
      await expect(bar.getByRole('link', { name: 'Open in the app' })).toHaveAttribute(
        'href',
        'tatva://professionals/rohit-bansal',
      );
    } else {
      await expect(
        page.getByText('Tatva is a phone app. Get it on your phone.').first(),
      ).toBeVisible();
      await expect(page.getByRole('complementary', { name: 'Open in the app' })).toHaveCount(0);
    }
  });

  test('a previous slug and a non-canonical path redirect permanently', async ({ request }) => {
    const old = await request.get(`${BASE}/professionals/studio-aangan-old`, { maxRedirects: 0 });
    expect([301, 308]).toContain(old.status());
    expect(old.headers()['location']).toBe(PROFILE_PATH);
    const upper = await request.get(`${BASE}/Professionals/Rohit-Bansal/`, { maxRedirects: 0 });
    expect(upper.status()).toBe(301);
    expect(new URL(upper.headers()['location']!, BASE).pathname).toBe(PROFILE_PATH);
  });

  test('not available: one 404 for every cause, noindex, the reason never shown', async ({
    page,
  }) => {
    for (const path of [
      '/professionals/nobody-here',
      '/professionals/me',
      `/professionals/rohit-bansal/work/${id(9599)}`,
    ]) {
      const res = await page.goto(`${BASE}${path}`);
      expect(res?.status(), path).toBe(404);
      await expect(page).toHaveTitle('Not available | Tatva');
      expect(await meta(page, 'meta[name="robots"]')).toBe('noindex, nofollow');
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    }
    await page.goto(`${BASE}/professionals/nobody-here`);
    await expect(
      page.getByRole('heading', { name: "This professional isn't available on Tatva." }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to the Tatva website' })).toBeVisible();
    await page.goto(`${BASE}/professionals/rohit-bansal/work/${id(9599)}`);
    await expect(
      page.getByRole('heading', { name: 'This project is no longer available' }),
    ).toBeVisible();
  });

  test('a server failure is a plain page with one action', async ({ page }) => {
    const res = await page.goto(`${BASE}/professionals/broken-pro`);
    expect(res?.status()).toBe(500);
    await expect(page.getByRole('heading', { name: "We couldn't load this page" })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Try again' })).toBeVisible();
  });

  test('a Hindi name is set in the Devanagari face', async ({ page }) => {
    await page.goto(`${BASE}/professionals/rohit-hindi`);
    await expect(page.getByRole('heading', { level: 1, name: 'रोहित बंसल' })).toHaveAttribute(
      'lang',
      'hi',
    );
    await expect(page.getByText('No work to show right now.')).toBeVisible();
  });
});

test.describe('the public project page', () => {
  test('renders the project with its facts, AI declaration, pair and strip, and its graph', async ({
    page,
  }) => {
    const res = await page.goto(`${BASE}${PROJECT_PATH}`);
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle('Compact modular kitchen for a 3 BHK by Rohit Bansal | Tatva');
    expect(await meta(page, 'meta[name="description"]')).toBe(
      'Kitchen project in DLF Phase 2, 2025, by Rohit Bansal, a professional verified by Tatva.',
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${BASE}${PROJECT_PATH}`,
    );
    await expect(
      page.getByRole('heading', { level: 1, name: 'Compact modular kitchen for a 3 BHK' }),
    ).toBeVisible();
    const facts = page.getByRole('list', { name: 'Project facts' });
    for (const f of ['Kitchen', 'DLF Phase 2', '2025', '4 photos'])
      await expect(facts.getByText(f)).toBeVisible();
    await expect(
      page.getByText('Edited or created with AI, as declared by the professional'),
    ).toBeVisible();
    await expect(page.getByText('Before', { exact: true })).toBeVisible();
    await expect(
      page.locator('img[alt="Photo 1 of 4, Compact modular kitchen for a 3 BHK"]').first(),
    ).toHaveAttribute('src', 'http://127.0.0.1:4100/img/1.jpg');
    // The first photo uses its fresh signed link; the rest the stable route (D-P8-118).
    await expect(
      page.locator('img[alt="Photo 2 of 4, Compact modular kitchen for a 3 BHK"]').first(),
    ).toHaveAttribute('src', `/images/${id(9702)}/display`);
    await expect(page.getByRole('link', { name: /Rohit Bansal.*View profile/ })).toHaveAttribute(
      'href',
      PROFILE_PATH,
    );
    const graph = JSON.parse(
      (await page.locator('script[type="application/ld+json"]').textContent())!,
    ) as { '@graph': { '@type': string }[] };
    expect(graph['@graph'].map((n) => n['@type'])).toEqual(['CreativeWork', 'BreadcrumbList']);
  });

  test('a project under another slug redirects to the current one', async ({ request }) => {
    const res = await request.get(`${BASE}/professionals/someone-else/work/${PROJECT}`, {
      maxRedirects: 0,
    });
    expect([301, 308]).toContain(res.status());
    expect(res.headers()['location']).toBe(PROJECT_PATH);
  });
});

test.describe('images, robots and sitemaps', () => {
  test('the stable image route re-signs per request and refuses anything else', async ({
    request,
  }) => {
    const ok = await request.get(`${BASE}/images/${id(9800)}/display`, { maxRedirects: 0 });
    expect(ok.status()).toBe(302);
    expect(ok.headers()['location']).toBe('/brand/tatva-share.png');
    expect(ok.headers()['cache-control']).toBe('no-store');
    expect(
      (await request.get(`${BASE}/images/not-a-file/display`, { maxRedirects: 0 })).status(),
    ).toBe(404);
    expect(
      (await request.get(`${BASE}/images/${id(9800)}/original`, { maxRedirects: 0 })).status(),
    ).toBe(404);
  });

  test('MB-2: w400 goes to the versioned path, which streams with immutable caching and an ETag', async ({
    request,
  }) => {
    const hop = await request.get(`${BASE}/images/${id(9800)}/w400`, { maxRedirects: 0 });
    expect(hop.status()).toBe(302);
    expect(hop.headers()['cache-control']).toBe('no-store');
    expect(hop.headers()['location']).toBe(`/images/${id(9800)}/w400/abcdef12`);
    const res = await request.get(`${BASE}/images/${id(9800)}/w400/abcdef12`);
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers()['content-type']).toBe('image/webp');
    const etag = res.headers()['etag'];
    expect(etag).toBe('"w400-abcdef12"');
    expect((await res.body()).toString('latin1')).toContain('WEBP');
    const again = await request.get(`${BASE}/images/${id(9800)}/w400/abcdef12`, {
      headers: { 'If-None-Match': etag! },
    });
    expect(again.status()).toBe(304);
    expect(
      (await request.get(`${BASE}/images/${id(9800)}/w400/00000000`, { maxRedirects: 0 })).status(),
    ).toBe(404);
    expect(
      (
        await request.get(`${BASE}/images/${id(9800)}/original/abcdef12`, { maxRedirects: 0 })
      ).status(),
    ).toBe(404);
  });

  test('robots turns crawlers away while indexing is off; the sitemaps list public pages only', async ({
    request,
  }) => {
    expect(await (await request.get(`${BASE}/robots.txt`)).text()).toBe(
      'User-agent: *\nDisallow: /\n',
    );
    const index = await request.get(`${BASE}/sitemap.xml`);
    expect(index.headers()['content-type']).toContain('application/xml');
    const body = await index.text();
    for (const k of ['listings', 'professionals', 'projects'])
      expect(body).toContain(`<loc>${BASE}/sitemap-${k}.xml</loc>`);
    expect(await (await request.get(`${BASE}/sitemap-professionals.xml`)).text()).toContain(
      `<loc>${BASE}${PROFILE_PATH}</loc><lastmod>2026-09-08T05:30:00.000Z</lastmod>`,
    );
    expect(await (await request.get(`${BASE}/sitemap-projects.xml`)).text()).toContain(
      PROJECT_PATH,
    );
    expect(await (await request.get(`${BASE}/sitemap-listings.xml`)).text()).not.toContain('<url>');
    expect((await request.get(`${BASE}/sitemap-everything.xml`)).status()).toBe(404);
  });

  test('the public root asks the first question and offers Find a professional (G-03)', async ({
    page,
  }) => {
    await page.goto(BASE);
    await expect(
      page.getByRole('heading', { level: 1, name: 'What would you like to design today?' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Find a professional/ })).toBeVisible();
  });
});

test.describe('WEB-PROFILE without script', () => {
  test.use({ javaScriptEnabled: false });

  test('reads in full; links and the photo disclosure work; Copy link is absent', async ({
    page,
  }) => {
    await page.goto(`${BASE}${PROFILE_PATH}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Rohit Bansal' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Work' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
    await page
      .getByRole('link', { name: 'Verified by Tatva: identity and business checked, Sep 2026' })
      .click();
    await expect(page).toHaveURL(/#verified$/);
  });
});
