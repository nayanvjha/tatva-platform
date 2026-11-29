import type { CollectionItemCard } from '@tatva/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/web-events', () => ({ webEvent: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const { CollectionCard } = await import('./CollectionCard');
const { listingMetadata } = await import('./Listing');
const { ShowMoreGrid, showMoreHref, appendCards } = await import('./ShowMore');
const web = await import('@/lib/web-collections');
const seo = await import('@/lib/seo');

const card = (o: Partial<CollectionItemCard> = {}): CollectionItemCard => ({
  id: '00000000-0000-4000-8000-0000000000a1',
  design_id: '00000000-0000-4000-8000-0000000000d1',
  title: 'Sage L-shaped kitchen with a quartz counter',
  file_id: '00000000-0000-4000-8000-0000000000f1',
  made_with_ai: false,
  credit: 'Photo: Tatva Environment',
  source: 'library',
  pinned: false,
  slug: 'sage-l-shaped-kitchen-with-a-quartz-counter',
  chips: ['12 x 10 ft · Estimated', 'Japandi'],
  portfolio_image_id: null,
  ...o,
});

describe('CollectionCard (07 section 5)', () => {
  it('shows the credit line, two chips, one link to the design, and never a price or rating', () => {
    const html = renderToStaticMarkup(<CollectionCard item={card()} saveOn />);
    expect(html).toContain('Photo: Tatva Environment');
    expect(html).toContain('12 x 10 ft · Estimated');
    expect(html).toContain(
      'href="/designs/00000000-0000-4000-8000-0000000000a1/sage-l-shaped-kitchen-with-a-quartz-counter"',
    );
    expect(html).toContain('Save Sage L-shaped kitchen');
    expect(html).not.toMatch(/₹|price|rating|stars/i);
  });

  it('marks a Tatva AI original "Made with Tatva AI" (chip and alt text) with no credit and no save button', () => {
    const html = renderToStaticMarkup(
      <CollectionCard
        item={card({ made_with_ai: true, source: 'ai_concept', credit: null })}
        saveOn
      />,
    );
    expect(html).toContain('Made with Tatva AI');
    expect(html).toContain('alt="Made with Tatva AI. Sage');
    expect(html).not.toContain('Photo: Tatva');
    expect(html).not.toContain('Save Sage');
  });
});

describe('filters in the query string', () => {
  it('reads known filters, drops unknown values, and writes them back in a stable order', () => {
    const f = web.filtersFromSearch({
      style: ['japandi', 'Bad Value', 'boho'],
      colour: 'greens',
      room_size: 'huge',
      sort: 'price',
      hide_ai: 'true',
      x: 'y',
    });
    expect(f).toEqual({ style: ['boho', 'japandi'], colour: ['greens'], hide_ai: true });
    expect(web.filterQuery(f)).toBe('style=boho&style=japandi&colour=greens&hide_ai=true');
    expect(
      web.filtersFromSearch(Object.fromEntries(new URLSearchParams(web.filterQuery(f)).entries())),
    ).toMatchObject({ colour: ['greens'], hide_ai: true });
    expect(web.pageFrom({ page: '3' })).toBe(3);
    expect(web.pageFrom({ page: '-1' })).toBe(1);
  });

  it('a filtered or cursor view is noindex, follow and canonical to the unfiltered page; page 2 is self-canonical', () => {
    const filtered = listingMetadata('/collections/rooms/kitchen', 'Kitchen', 'd', {
      style: 'japandi',
    });
    expect(filtered.robots).toEqual({ index: false, follow: true });
    expect(String(filtered.alternates?.canonical as string)).toMatch(
      /\/collections\/rooms\/kitchen$/,
    );
    const p2 = listingMetadata('/collections/rooms/kitchen', 'Kitchen', 'd', { page: '2' });
    expect(p2.robots).toBeUndefined();
    expect(String(p2.alternates?.canonical as string)).toMatch(
      /\/collections\/rooms\/kitchen\?page=2$/,
    );
    expect(String(p2.title && (p2.title as { absolute: string }).absolute)).toBe(
      'Kitchen designs and ideas | Tatva',
    );
  });
});

describe('structured data (07 section 13)', () => {
  it('collection and design graphs pass the allow-list and hold no rating, review or offer', () => {
    const g1 = seo.collectionGraph(
      'https://t.example',
      '/collections/rooms/kitchen',
      'Kitchen',
      [{ name: 'A', path: '/designs/x/a' }],
      [
        { name: 'Collections', path: '/collections' },
        { name: 'Kitchen', path: '/collections/rooms/kitchen' },
      ],
    );
    const g2 = seo.designGraph(
      'https://t.example',
      '/designs/x/a',
      'A',
      { fileId: '00000000-0000-4000-8000-0000000000f1', credit: 'Photo: Tatva' },
      [{ name: 'Collections', path: '/collections' }],
    );
    for (const g of [g1, g2]) {
      expect(seo.jsonLdProblems(g)).toEqual([]);
      expect(seo.serializeJsonLd(g)).not.toMatch(/AggregateRating|Review|Offer|price/);
    }
    expect(seo.serializeJsonLd(g2)).toContain('"creditText":"Photo: Tatva"');
  });
});

describe('"Show more" in place (G-07 gap)', () => {
  it('keeps the filters in the no-script link and never shows a card twice', () => {
    expect(showMoreHref('/collections/rooms/kitchen', 'style=japandi', 'c2')).toBe(
      '/collections/rooms/kitchen?style=japandi&cursor=c2',
    );
    expect(showMoreHref('/collections/rooms/kitchen', '', 'c2')).toBe(
      '/collections/rooms/kitchen?cursor=c2',
    );
    const a = card();
    const b = card({ id: '00000000-0000-4000-8000-0000000000a2' });
    expect(appendCards([a], [a, b]).map((c) => c.id)).toEqual([a.id, b.id]);
  });

  it('draws the first page with a real link to the next one, and none on the last page', () => {
    const props = {
      label: 'Kitchens',
      saveOn: false,
      slug: 'kitchens',
      apiQuery: 'style=japandi&limit=24',
      path: '/collections/rooms/kitchen',
      pageQuery: 'style=japandi',
    };
    const html = renderToStaticMarkup(<ShowMoreGrid {...props} items={[card()]} nextCursor="c2" />);
    expect(html).toContain('href="/collections/rooms/kitchen?style=japandi&amp;cursor=c2"');
    expect(html).toContain('data-testid="show-more"');
    expect(
      renderToStaticMarkup(<ShowMoreGrid {...props} items={[card()]} nextCursor={null} />),
    ).not.toContain('show-more');
  });
});
