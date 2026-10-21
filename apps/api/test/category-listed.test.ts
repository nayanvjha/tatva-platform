import { categoryListedSql } from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { categoryListed } from '../src/modules/discovery/rules';
import { type ProfileFacts, professionalPublic } from '../src/modules/portfolio/rules';

/**
 * Parity of the listing rule (D-P8-07, MVP-D-085): `categoryListed` and its SQL twin
 * `categoryListedSql` agree for every category and threshold below. The rule counts publicly
 * visible professionals (`professionalPublic`) holding a category as primary or additional
 * category; it never changes who is visible.
 */

const NOW = '2026-10-21T08:00:00.000Z';
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

const STATUSES = ['active', 'active', 'inactive', 'draft'] as const;
const categories: { id: string; status: (typeof STATUSES)[number] }[] = [];
/** Each professional: its profile facts and the categories it holds (index into `categories`). */
const pros: { facts: ProfileFacts; holds: number[] }[] = [];

beforeAll(async () => {
  temp = await createTempDatabase({ seed: false });
  const sql = temp.sql;
  for (const [i, status] of STATUSES.entries()) {
    const [c] = await sql<{ id: string }[]>`
      INSERT INTO categories (slug, name, status, published_at)
      VALUES (${`listed-${i}`}, ${`Listed ${i}`}, ${status},
              ${status === 'active' ? NOW : null}::timestamptz)
      RETURNING id`;
    categories.push({ id: c!.id, status });
  }
  // [primary, additional[], user status, verification status]
  const shapes: [number, number[], string, string][] = [
    [0, [], 'active', 'verified'],
    [0, [1], 'active', 'verified'],
    [0, [], 'active', 'pending'],
    [0, [], 'suspended', 'verified'],
    [1, [], 'deletion_pending', 'verified'],
    [1, [], 'active', 'rejected'],
    [2, [0], 'active', 'verified'],
    [2, [], 'active', 'verified'],
    [3, [2], 'active', 'verified'],
  ];
  for (const [n, [primary, extra, userStatus, verificationStatus]] of shapes.entries()) {
    const [u] = await sql<{ id: string }[]>`
      INSERT INTO users (phone, status, suspended_at, suspension_reason_code)
      VALUES (${`+9191000${String(n).padStart(5, '0')}`}, ${userStatus},
              ${userStatus === 'suspended' ? NOW : null}::timestamptz,
              ${userStatus === 'suspended' ? 'other' : null})
      RETURNING id`;
    const [p] = await sql<{ id: string }[]>`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id,
                                 verification_status, verified_at)
      VALUES (${u!.id}, ${`listed-pro-${n}`}, 'Listed owner', ${categories[primary]!.id},
              ${verificationStatus}, ${verificationStatus === 'verified' ? NOW : null}::timestamptz)
      RETURNING id`;
    for (const e of extra) {
      await sql`INSERT INTO professional_categories (professional_id, category_id)
                VALUES (${p!.id}, ${categories[e]!.id})`;
    }
    const holds = [primary, ...extra];
    pros.push({
      holds,
      facts: {
        userStatus,
        verificationStatus,
        hasActiveCategory: holds.some((h) => categories[h]!.status === 'active'),
        deletedAt: null,
      },
    });
  }
});

afterAll(async () => {
  await temp?.drop();
});

describe('categoryListed and categoryListedSql', () => {
  it.each([0, 1, 2, 3])('agree for every category at threshold %i', async (min) => {
    const rows = await temp.sql<{ id: string; listed: boolean }[]>`
      SELECT c.id, ${temp.sql.unsafe(categoryListedSql('c', min))} AS listed FROM categories c`;
    for (const [i, c] of categories.entries()) {
      const publicProfessionals = pros.filter(
        (p) => p.holds.includes(i) && professionalPublic(p.facts),
      ).length;
      const expected = categoryListed({ status: c.status, publicProfessionals }, min);
      expect({ category: i, listed: rows.find((r) => r.id === c.id)!.listed }).toEqual({
        category: i,
        listed: expected,
      });
    }
  });

  it('lists an active category from one public professional at the default threshold', () => {
    expect(categoryListed({ status: 'active', publicProfessionals: 1 }, 1)).toBe(true);
    expect(categoryListed({ status: 'active', publicProfessionals: 0 }, 1)).toBe(false);
    expect(categoryListed({ status: 'inactive', publicProfessionals: 5 }, 1)).toBe(false);
  });

  it('refuses a bad alias or threshold', () => {
    expect(() => categoryListedSql('c; drop', 1)).toThrow(/bad SQL alias/);
    expect(() => categoryListedSql('c', 1.5)).toThrow(/bad minPublic/);
    expect(() => categoryListedSql('c', -1)).toThrow(/bad minPublic/);
  });
});
