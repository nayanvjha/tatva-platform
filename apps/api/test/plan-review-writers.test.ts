import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * BF-141 (DS-054 item 15, DS-055 item 12): only the review service writes `plan_reviews` and
 * `plan_review_comments`, and only the site visit service writes `site_visits`, `site_measurements`,
 * `site_measurement_photos` and `execution_approvals`. No console route, worker job or AI code may
 * insert or update them. The worker's erasure (J-10) may only anonymise, and never inserts.
 */
const ROOT = join(__dirname, '..', '..', '..');
const SCAN = ['apps/api/src', 'apps/worker/src', 'packages/ai/src', 'apps/web/src'];
const OWNERS: Record<string, string[]> = {
  plan_reviews: ['apps/api/src/modules/plan-reviews/plan-reviews.service.ts'],
  plan_review_comments: ['apps/api/src/modules/plan-reviews/plan-reviews.service.ts'],
  site_visits: ['apps/api/src/modules/site-visits/site-visits.service.ts'],
  site_measurements: ['apps/api/src/modules/site-visits/site-visits.service.ts'],
  site_measurement_photos: ['apps/api/src/modules/site-visits/site-visits.service.ts'],
  execution_approvals: ['apps/api/src/modules/site-visits/site-visits.service.ts'],
};
/** J-10 erasure: UPDATE to anonymise only (never INSERT). */
const ERASURE = 'apps/worker/src/jobs/deletion.ts';

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) continue;
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe('only the owning services write review, visit and approval tables', () => {
  it('finds no INSERT, UPDATE or DELETE on them anywhere else', () => {
    const found: string[] = [];
    for (const dir of SCAN)
      for (const f of files(join(ROOT, dir))) {
        const rel = relative(ROOT, f);
        const text = readFileSync(f, 'utf8');
        for (const [table, owners] of Object.entries(OWNERS)) {
          const writes = new RegExp(
            `\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+${table}\\b`,
            'i',
          );
          if (!writes.test(text) || owners.includes(rel)) continue;
          if (rel === ERASURE && !new RegExp(`INSERT\\s+INTO\\s+${table}\\b`, 'i').test(text))
            continue;
          found.push(`${rel}: ${table}`);
        }
      }
    expect(found).toEqual([]);
  });

  it('the owning services do write them (the test reads the right files)', () => {
    const reviews = readFileSync(join(ROOT, OWNERS.plan_reviews![0]!), 'utf8');
    expect(reviews).toMatch(/INSERT INTO plan_reviews/);
    const visits = readFileSync(join(ROOT, OWNERS.site_visits![0]!), 'utf8');
    expect(visits).toMatch(/INSERT INTO execution_approvals/);
  });
});
