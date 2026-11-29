import { CollectionItemsQuery } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { facetQuery, filtersFrom, itemsQuery } from './collections.query';

const C = '00000000-0000-4000-8000-0000000000c1';

describe('collections facet query builder (G-05 task 8)', () => {
  it('normalises filters: sorted, de-duplicated, defaults off', () => {
    const f = filtersFrom(CollectionItemsQuery.parse({ style: ['japandi', 'boho', 'japandi'] }));
    expect(f).toEqual({
      node: null,
      style: ['boho', 'japandi'],
      colour: [],
      material: [],
      roomSize: null,
      bhk: null,
      homeType: null,
      realOnly: false,
      hideAi: false,
    });
  });

  it('never puts a query-string value into the SQL text: every value is a numbered parameter', () => {
    const f = filtersFrom(
      CollectionItemsQuery.parse({
        node: 'l-shaped',
        style: 'japandi',
        colour: 'greens',
        material: 'marble',
        room_size: 'medium',
        bhk: '3bhk',
        home_type: 'villa',
        real_projects_only: 'true',
        hide_ai: 'true',
      }),
    );
    const b = itemsQuery(C, f, 'recommended', { k: [0, 1, -100], id: C }, 24);
    for (const v of ['l-shaped', 'japandi', 'greens', 'marble', 'medium', '3bhk', 'villa', C]) {
      expect(b.text).not.toContain(v);
    }
    expect(b.params).toEqual(
      expect.arrayContaining([
        C,
        ['l-shaped'],
        ['japandi'],
        'styles',
        ['greens'],
        'colours',
        ['marble'],
        'materials',
        'medium',
        '3bhk',
        'villa',
        25,
      ]),
    );
    expect(b.text).toContain(`v.source_kind = 'idea'`);
    expect(b.text).toContain('NOT v.made_with_ai');
    expect(b.text).toContain('collection_items_visible');
    // Keyset: one row comparison, ascending keys.
    expect(b.text).toMatch(/\(s\.k1, s\.k2, s\.k3, s\.item_id\) > \(\$\d+::float8/);
    expect(b.text).toContain('ORDER BY s.k1, s.k2, s.k3, s.item_id');
  });

  it('sorts by editor order, newest or real saves in 30 days, never by price', () => {
    const f = filtersFrom({});
    expect(itemsQuery(C, f, 'recommended', null, 24).text).toContain(
      'CASE WHEN v.pinned THEN 0 ELSE 1 END',
    );
    expect(itemsQuery(C, f, 'newest', null, 24).text).toContain(
      '-extract(epoch FROM v.published_at)',
    );
    const saved = itemsQuery(C, f, 'most_saved', null, 24).text;
    expect(saved).toContain("interval '30 days'");
    expect(saved).toContain('count(DISTINCT b.added_by_user_id)');
    for (const s of ['recommended', 'newest', 'most_saved'] as const)
      expect(itemsQuery(C, f, s, null, 24).text).not.toMatch(/price|paise/i);
  });

  it('a facet leaves its own filter out and hides options with no items', () => {
    const f = filtersFrom(CollectionItemsQuery.parse({ style: 'japandi', colour: 'greens' }));
    const style = facetQuery(C, f, 'style', null);
    expect(style.params).not.toContainEqual(['japandi']);
    expect(style.params).toContainEqual(['greens']);
    expect(style.text).toContain('HAVING count(DISTINCT v.item_id) > 0');
    expect(style.text).toContain("n.status = 'live'");
    // Child nodes only exist under a collection's own node.
    expect(facetQuery(C, f, 'node', null).text).toContain('FALSE');
  });
});
