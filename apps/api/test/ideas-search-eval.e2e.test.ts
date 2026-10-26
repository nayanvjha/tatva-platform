import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IdeasSearchResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

/**
 * MB-5-T13: the frozen search evaluation set `eval/search/v1` (40 queries). In CI this asserts the
 * chip expectations against the seeded taxonomy through the real route; result ids per environment
 * and human relevance are captured by `scripts/ideas-eval.mjs` (prompt 06 section 5 item 7).
 */

interface EvalQuery {
  id: string;
  category: string;
  q: string;
  expected_chips: { kind: string; slug: string }[];
}
const set = JSON.parse(
  readFileSync(join(__dirname, 'ideas', 'eval', 'search-v1.json'), 'utf8'),
) as { queries: EvalQuery[] };

let h: Harness;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.canvas'`;
  await h.db
    .sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":1000}' WHERE key = 'limits.rate'`;
  // Styles are draft until the founder approves them (D-MB4-05); the evaluation reads them as active.
  await h.db.sql`UPDATE styles SET status = 'active'`;
});

afterAll(async () => {
  await h?.close();
});

describe('search evaluation set v1 (MB-5)', () => {
  it('has 40 frozen queries, ten in each category', () => {
    expect(set.queries).toHaveLength(40);
    const counts: Record<string, number> = {};
    for (const q of set.queries) counts[q.category] = (counts[q.category] ?? 0) + 1;
    expect(counts).toEqual({ chip_only: 10, short_text: 10, hindi_or_misspelt: 10, mixed: 10 });
  });

  it.each(set.queries.map((q) => [q.id, q] as const))(
    '%s recognises its expected chips',
    async (_id, q) => {
      const res = await request(h.app.getHttpServer())
        .post('/api/v1/ideas/search')
        .send({ q: q.q })
        .expect(200);
      const got = IdeasSearchResult.parse(res.body)
        .meta.interpreted.map((c) => `${c.kind}:${c.slug}`)
        .sort();
      expect(got).toEqual(q.expected_chips.map((c) => `${c.kind}:${c.slug}`).sort());
    },
  );
});
