// @vitest-environment jsdom
import { FEATURE_FLAGS } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureFor } from '@/content/site/captures';
import { AI_COPY } from '@/content/site/ai';
import { HOME_COPY } from '@/content/site/home';
import { limitLine, PRICING_COPY } from '@/content/site/pricing';
import { PRODUCT_COPY } from '@/content/site/product';
import { isFollowOnly, isNeverIndexed } from '@/proxy';
import { homeGraph, jsonLdProblems, serializeJsonLd } from '@/lib/seo';
import type { SiteFeatures } from '@/lib/site-features';
import { capabilityRows, journeyStates } from '@/lib/site-pages';
import { queryFrom } from '@/lib/site-search';
import {
  aiLabel,
  demoRefusal,
  readShowcase,
  sceneHasToggle,
  type DemoCandidate,
} from '@/lib/site-showcase';
import { stepFor } from '@/components/welcome/WelcomeFlow';
import { CaptureBlock } from './CaptureBlock';
import { SceneToggle } from './SceneToggle';
import { tourModules } from './EditorialHome';

vi.mock('@/lib/web-events', () => ({ webEvent: vi.fn() }));

const F: SiteFeatures = {
  ideas: true,
  products: true,
  productSearch: true,
  plan: true,
  redesign: true,
  signIn: true,
  memberShell: false,
  editorial: true,
  flagsRead: true,
  canvas: false,
  projectSpine: false,
  collections: false,
};

const real: DemoCandidate = {
  output_file_id: '00000000-0000-4000-8000-000000000a01',
  input_file_id: '00000000-0000-4000-8000-000000000a02',
  run_status: 'done',
  provider: 'gemini',
  model_id: 'gemini-image-1',
  finished_at: '2026-11-20T06:00:00.000Z',
  showcase_consent_at: '2026-11-21T06:00:00.000Z',
  alt: 'A living room with a teak wall',
  input_alt: 'The living room before',
};

describe('sections with no real data render nothing (G-04)', () => {
  it('a capture block with no stored capture is absent', () => {
    expect(captureFor('studio')).toBeNull();
    expect(renderToStaticMarkup(<CaptureBlock module="studio" />)).toBe('');
  });

  it('reads a stored capture only in the right shape, with its source line', () => {
    const m = {
      captures: [
        {
          module: 'studio',
          file_id: '00000000-0000-4000-8000-000000000b01',
          alt: 'The Studio workspace',
          source: 'Product capture, 24 November 2026',
          width: 1280,
          height: 800,
        },
      ],
    };
    expect(captureFor('studio', m)?.source).toBe('Product capture, 24 November 2026');
    expect(
      captureFor('studio', { captures: [{ ...m.captures[0], source: 'Stock photo' }] }),
    ).toBeNull();
  });

  it('the product tour lists no module that is off, and video is never live yet', () => {
    expect(tourModules({ ...F, redesign: false, plan: false }).filter((t) => t.live)).toEqual([]);
    expect(tourModules(F).find((t) => t.module === 'video')?.live).toBe(false);
  });

  it('today there is no showcase, so scene, before and after, and the Studio demo are absent', async () => {
    expect(await readShowcase()).toEqual({ scene: null, compare: null, studio: null });
  });
});

describe('Tatva AI demonstrations (05_WEBSITE 4.3, prompt section 7)', () => {
  it('refuses any output from the fake adapter', async () => {
    expect(demoRefusal({ ...real, provider: 'fake' })).toBe('fake_provider');
    expect(demoRefusal({ ...real, provider: ' FAKE ' })).toBe('fake_provider');
    const s = await readShowcase(() =>
      Promise.resolve({ scene: null, demos: [{ ...real, provider: 'fake' }] }),
    );
    expect(s.compare).toBeNull();
  });

  it('refuses unfinished runs, no consent and a missing input', () => {
    expect(demoRefusal({ ...real, run_status: 'running' })).toBe('not_done');
    expect(demoRefusal({ ...real, showcase_consent_at: null })).toBe('no_consent');
    expect(demoRefusal({ ...real, input_file_id: null })).toBe('no_input');
    expect(demoRefusal(real)).toBeNull();
  });

  it('labels a real output "Made with Tatva AI · {model} · {date}"', async () => {
    const s = await readShowcase(() => Promise.resolve({ scene: null, demos: [real] }));
    expect(s.compare?.label).toBe('Made with Tatva AI · gemini-image-1 · 20 November 2026');
    expect(s.compare?.alt.startsWith('Made with Tatva AI.')).toBe(true);
    expect(aiLabel('m', '2026-01-01T00:00:00.000Z')).toBe(
      'Made with Tatva AI · m · 1 January 2026',
    );
  });
});

describe('Daylight and Evening toggle (05_WEBSITE section 6)', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const pair = {
    daylight: {
      fileId: '00000000-0000-4000-8000-000000000c01',
      alt: 'The room in daylight',
      credit: 'Photo: Tatva',
    },
    evening: {
      fileId: '00000000-0000-4000-8000-000000000c02',
      alt: 'The room in the evening',
      credit: 'Photo: Tatva',
    },
  };

  it('is absent with only one image', () => {
    expect(sceneHasToggle({ ...pair, evening: null })).toBe(false);
    act(() => root.render(<SceneToggle scene={{ ...pair, evening: null }} />));
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('marks the chosen light with aria-pressed', () => {
    act(() => root.render(<SceneToggle scene={pair} />));
    const [day, evening] = [...host.querySelectorAll('button')];
    expect(day!.textContent).toBe(HOME_COPY.scene.daylight);
    expect(day!.getAttribute('aria-pressed')).toBe('true');
    expect(evening!.getAttribute('aria-pressed')).toBe('false');
    act(() => evening!.click());
    expect(evening!.getAttribute('aria-pressed')).toBe('true');
    expect(day!.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('structured data and indexing (05_WEBSITE 9)', () => {
  it('the homepage graph is Organization and WebSite with SearchAction, with no rating, review or offer', () => {
    const g = homeGraph('https://tatva.example');
    expect(jsonLdProblems(g)).toEqual([]);
    const json = serializeJsonLd(g);
    expect(json).not.toMatch(/AggregateRating|Review|Offer|aggregateRating|review|offers|price/);
    expect(g['@graph'].map((n) => n['@type'])).toEqual(['Organization', 'WebSite']);
    expect(json).toContain('https://tatva.example/search?q={search_term_string}');
  });

  it('search is noindex, follow; welcome is never indexed; editorial pages are indexable', () => {
    expect(isFollowOnly('/search')).toBe(true);
    expect(isNeverIndexed('/search')).toBe(true);
    expect(isNeverIndexed('/welcome')).toBe(true);
    for (const p of ['/', '/product', '/studio', '/ai', '/pricing', '/professionals', '/help'])
      expect(isNeverIndexed(p)).toBe(false);
  });
});

describe('pricing is honest (05_WEBSITE 4.12)', () => {
  it('has no rupee figure, price, checkout or countdown in its words', () => {
    const words = JSON.stringify(PRICING_COPY) + limitLine({ count: 5, period_days: 7 });
    expect(words).not.toMatch(
      /₹|\bRs\.?\b|\bINR\b|rupee|paise|checkout|secured by|countdown|per month|\/mo\b/i,
    );
  });

  it('states the limit as stored: daily only when the period is one day', () => {
    expect(limitLine({ count: 3, period_days: 1 })).toBe(
      'Tatva AI designs have a daily limit: 3 a day for each member.',
    );
    expect(limitLine({ count: 5, period_days: 7 })).toBe(
      'Tatva AI designs have a limit: 5 every 7 days for each member.',
    );
  });
});

describe('product journey and Tatva AI table follow the live flags', () => {
  it('a step that is not built says Not set up yet; a built one links to a working page', () => {
    const s = journeyStates(F, { edits: 'on', variations: 'off', sharing: 'on' });
    expect(s.studio).toEqual({ state: 'live', href: '/studio' });
    expect(s.variations).toEqual({ state: 'not_set_up' });
    expect(s.animate).toEqual({ state: 'not_set_up' });
    expect(s.canvas).toEqual({ state: 'not_set_up' });
    expect(s.save).toEqual({ state: 'app' });
    expect(PRODUCT_COPY.steps).toHaveLength(8);
    const off = journeyStates(
      { ...F, ideas: false, products: false, redesign: false },
      {
        edits: 'on',
        variations: 'on',
        sharing: 'off',
      },
    );
    expect(Object.values(off).filter((x) => x.state === 'live')).toEqual([]);
  });

  it('Tatva AI rows: on is Live, not set up says so, off is absent; every row is a real registry flag', () => {
    const ids = new Set(FEATURE_FLAGS.map((f) => f.id));
    for (const r of AI_COPY.rows) expect(ids.has(r.flag)).toBe(true);
    const rows = capabilityRows({
      photo_analysis: { state: 'on' },
      ai_redesign: { state: 'not_set_up' },
      moodboard: { state: 'off' },
    });
    expect(rows.map((r) => [r.flag, r.status])).toEqual([
      ['photo_analysis', 'live'],
      ['ai_redesign', 'not_set_up'],
    ]);
    expect(capabilityRows(null)).toEqual([]);
    expect(AI_COPY.outsideIndia).toContain('may be processed outside India');
  });
});

describe('search and onboarding', () => {
  it('trims the query to one line of at most 100 characters', () => {
    expect(queryFrom('  pooja   corner ')).toBe('pooja corner');
    expect(queryFrom(['a'])).toBe('');
    expect(queryFrom('x'.repeat(300))).toHaveLength(100);
  });

  it('welcome follows the phone order: consent, name, role, area or professional, done', () => {
    const base = {
      consent: { required: false, reason: null, notice_ids: [] },
      onboarding: {
        name_done: true,
        role_done: true,
        homeowner_done: true,
        professional_step: null,
        professional_done: null,
      },
      roles: ['homeowner'],
    };
    const me = (o: Record<string, unknown>) => ({ ...base, ...o }) as never;
    expect(
      stepFor(me({ consent: { required: true, reason: 'first_consent', notice_ids: [] } })),
    ).toBe('consent');
    expect(stepFor(me({ onboarding: { ...base.onboarding, name_done: false } }))).toBe('name');
    expect(stepFor(me({ onboarding: { ...base.onboarding, role_done: false } }))).toBe('role');
    expect(stepFor(me({ onboarding: { ...base.onboarding, homeowner_done: false } }))).toBe('area');
    expect(
      stepFor(
        me({
          roles: ['professional'],
          onboarding: { ...base.onboarding, homeowner_done: null, professional_done: false },
        }),
      ),
    ).toBe('pro');
    expect(stepFor(me({}))).toBe('done');
  });
});
