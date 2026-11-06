import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { studioMixedPageQuery } from '../studio/studio.query';
import { feedQuery, type IdeaFilters } from './ideas.query';

const dialect = new PgDialect();
const none: IdeaFilters = {
  rooms: [],
  styles: [],
  category: null,
  localities: [],
  pairsOnly: false,
};
const ORDER = 'ORDER BY i.is_main DESC, i.pro_newest DESC, i.published_at DESC, i.idea_id DESC';

/** The ORDER BY clauses of a compiled query, in order. */
const orders = (sql: string) => sql.match(/ORDER BY i\.is_main[^\n]*/g) ?? [];

describe('MB-7 feed scope keeps the published order (prompt 08 section 7)', () => {
  it('the filtered and the unfiltered feed share one ORDER BY, character for character', () => {
    const plain = dialect.sqlToQuery(feedQuery(none, null, null, 20)).sql;
    const scoped = dialect.sqlToQuery(
      feedQuery(none, null, null, 20, {
        room_types: ['kitchen'],
        style_ids: ['00000000-0000-4000-8000-000000000001'],
      }),
    ).sql;
    expect(orders(plain)).toEqual([ORDER, ORDER]);
    expect(orders(scoped)).toEqual(orders(plain));
    // The scope only adds a WHERE condition: rooms OR styles.
    expect(scoped).toContain('i.room_type::text IN');
    expect(scoped).toContain(' OR EXISTS (SELECT 1 FROM portfolio_project_styles ps');
    expect(plain).not.toContain(
      'portfolio_project_styles ps\n                             WHERE ps.project_id = i.project_id\n                               AND ps.style_id',
    );
  });
});

describe('TC-6a "Not for me" only removes rows (D-TC-93)', () => {
  const viewer = '00000000-0000-4000-8000-0000000000aa';

  it('adds the hide condition for a signed-in viewer and keeps the ORDER BY character for character', () => {
    const guest = dialect.sqlToQuery(feedQuery(none, null, null, 20)).sql;
    const member = dialect.sqlToQuery(feedQuery(none, viewer, null, 20)).sql;
    expect(guest).not.toContain('studio_hidden');
    expect(member).toContain('NOT EXISTS (SELECT 1 FROM studio_hidden h');
    expect(orders(member)).toEqual(orders(guest));
  });

  it('applies chosen interests as one more OR group, never as an order', () => {
    const scoped = dialect.sqlToQuery(
      feedQuery(none, viewer, null, 20, {
        room_types: [],
        style_ids: [],
        interests: {
          material_ids: ['00000000-0000-4000-8000-000000000002'],
          colour_family_ids: ['00000000-0000-4000-8000-000000000003'],
          colour_min_share: 0.25,
        },
      }),
    ).sql;
    expect(scoped).toContain("ft.source <> 'model_suggested'");
    expect(scoped).toContain('file_colour_families fc');
    expect(orders(scoped)).toEqual([ORDER, ORDER]);
  });

  it('drops hidden library designs from the mixed Studio page for that viewer only', () => {
    const library = sql`SELECT NULL::uuid AS design_id, now() AS design_published_at`;
    const filters = { category: null, rooms: [], styles: [] };
    const member = dialect.sqlToQuery(studioMixedPageQuery(filters, viewer, library, null, 20)).sql;
    const guest = dialect.sqlToQuery(studioMixedPageQuery(filters, null, library, null, 20)).sql;
    expect(member).toContain("h.item_kind = 'design' AND h.item_id = l.design_id");
    expect(guest).not.toContain('studio_hidden');
  });
});
