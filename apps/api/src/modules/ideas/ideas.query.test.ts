import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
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
