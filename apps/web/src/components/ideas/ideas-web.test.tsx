import type { Idea } from '@tatva/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { bandsFrom, feedPath } from '@/lib/web-ideas';
import { BandLinks, IdeasGrid, ideasHref, WEB_IDEAS_COPY } from './IdeasGrid';

const idea: Idea = {
  id: '00000000-0000-4000-8000-000000000001',
  project_id: '00000000-0000-4000-8000-000000000101',
  project_title: 'Warm living',
  professional: { id: 'p', slug: 'meera', display_name: 'Meera Shah', verified: true },
  image: {
    file_id: 'f',
    display: 'https://x/d',
    thumb: null,
    w400: 'https://x/w400',
    w800: null,
    width: 800,
    height: 600,
    placeholder_hash: null,
    alt: 'Living room by Meera Shah',
  },
  room_type: 'living',
  styles: [],
  caption: null,
  is_main: true,
  pair: null,
  published_at: '2026-11-01T00:00:00.000Z',
  is_sample: true,
};

describe('EC-I-10 web Ideas (EC-007)', () => {
  it('cards show the photo, who made it and Sample; never a price or product', () => {
    const out = renderToStaticMarkup(<IdeasGrid ideas={[idea]} />);
    expect(out).toContain('href="/ideas/00000000-0000-4000-8000-000000000001"');
    expect(out).toContain('alt="Living room by Meera Shah"');
    expect(out).toContain('By Meera Shah');
    expect(out).toContain(WEB_IDEAS_COPY.sample);
    expect(out).not.toMatch(/₹|price|buy/i);
  });

  it('reads only known tags from the address and builds the API path', () => {
    expect(bandsFrom({ home_type: '2bhk', budget: 'cheap', room_size: ['a', 'b'] })).toEqual({
      home_type: '2bhk',
    });
    expect(feedPath({ budget: 'comfort' }, undefined)).toBe('/ideas?limit=24&budget=comfort');
    expect(feedPath({}, 'x'.repeat(3000))).toBe('/ideas?limit=24');
    expect(ideasHref({ room_size: 'compact' }, 'abc')).toBe('/ideas?room_size=compact&cursor=abc');
  });

  it('filter links toggle one choice per group and mark the chosen one', () => {
    const out = renderToStaticMarkup(<BandLinks bands={{ home_type: '2bhk' }} />);
    expect(out).toContain('aria-current="true"');
    // The chosen chip links to the feed without it; another chip replaces it.
    expect(out).toContain('href="/ideas"');
    expect(out).toContain('href="/ideas?home_type=3bhk"');
    expect(out).toContain('href="/ideas?home_type=2bhk&amp;budget=essential"');
  });
});
