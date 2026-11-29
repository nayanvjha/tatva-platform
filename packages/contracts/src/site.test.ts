import { describe, expect, it } from 'vitest';
import { SitemapKind } from './discovery';
import { CLIENT_EVENT_PROPS } from './events';
import { AppLimits, SITE_PAGES, sitePageEntries } from './site';

describe('G-04 site contracts', () => {
  it('names the two static sitemap kinds', () => {
    expect(SitemapKind.options).toEqual([
      'listings',
      'professionals',
      'projects',
      'pages',
      'guides',
      'collections',
      'designs',
    ]);
  });

  it('lists editorial pages only while the editorial site is on, with the words date as lastmod', () => {
    const off = sitePageEntries('pages', false).map((e) => e.path);
    const on = sitePageEntries('pages', true).map((e) => e.path);
    expect(off).toEqual(['/', '/professionals']);
    expect(on).toEqual(['/', '/product', '/studio', '/ai', '/pricing', '/professionals']);
    expect(sitePageEntries('guides', false)).toEqual([
      { path: '/help', lastmod: '2026-11-24T00:00:00.000Z' },
    ]);
    // Never indexed, so never in a sitemap.
    expect(
      SITE_PAGES.some((p) => p.path.startsWith('/search') || p.path.startsWith('/welcome')),
    ).toBe(false);
  });

  it('carries fixed keys only in the site events', () => {
    expect(
      CLIENT_EVENT_PROPS.site_cta_clicked.parse({ page: 'home', cta: 'start_designing' }),
    ).toBeTruthy();
    expect(() =>
      CLIENT_EVENT_PROPS.site_cta_clicked.parse({
        page: 'home',
        cta: 'start_designing',
        href: '/x',
      }),
    ).toThrow();
    expect(() => CLIENT_EVENT_PROPS.site_toggle_used.parse({ mood: 'night' })).toThrow();
    expect(CLIENT_EVENT_PROPS.site_compare_dragged.parse({ page: 'home' })).toEqual({
      page: 'home',
    });
  });

  it('AppLimits holds counts and periods, never a price', () => {
    const ok = AppLimits.parse({ ai_designs: { count: 5, period_days: 7 }, room_analysis: null });
    expect(ok.ai_designs?.count).toBe(5);
    expect(() =>
      AppLimits.parse({
        ai_designs: { count: 5, period_days: 7, price_paise: 0 },
        room_analysis: null,
      }),
    ).toThrow();
  });
});
