import { describe, expect, it } from 'vitest';
import { IdeasQuery, UpdatePortfolioProject } from './index';

describe('ideas contracts (MB-4)', () => {
  it('reads one or repeated query values as arrays', () => {
    expect(
      IdeasQuery.parse({
        room: 'kitchen',
        style: ['japandi', 'minimal'],
        pairs_only: 'true',
        limit: '30',
      }),
    ).toEqual({ room: ['kitchen'], style: ['japandi', 'minimal'], pairs_only: true, limit: 30 });
  });

  it('refuses a third style, a sixth locality, an unknown room, free text and unknown keys', () => {
    expect(IdeasQuery.safeParse({ style: ['a', 'b', 'c'] }).success).toBe(false);
    expect(IdeasQuery.safeParse({ locality: ['a', 'b', 'c', 'd', 'e', 'f'] }).success).toBe(false);
    expect(IdeasQuery.safeParse({ room: 'garage' }).success).toBe(false);
    expect(IdeasQuery.safeParse({ style: 'Warm modern' }).success).toBe(false);
    expect(IdeasQuery.safeParse({ q: 'kitchen' }).success).toBe(false);
    expect(IdeasQuery.safeParse({ limit: '51' }).success).toBe(false);
  });

  it('lets a project PATCH carry at most two style ids', () => {
    const ids = ['2b6c4a3e-1f0a-4f6a-9a3b-1a2b3c4d5e6f', '3c7d5b4f-2a1b-4b7c-8b4c-2b3c4d5e6f70'];
    expect(UpdatePortfolioProject.safeParse({ style_ids: ids, show_in_ideas: false }).success).toBe(
      true,
    );
    expect(UpdatePortfolioProject.safeParse({ style_ids: [...ids, ids[0]] }).success).toBe(false);
  });
});

describe('Ideas search contracts (MB-5)', () => {
  it('normalises the text and refuses six digits in a row', async () => {
    const { IdeasSearchBody } = await import('./ideas');
    expect(IdeasSearchBody.parse({ q: '  Warm   Wooden ' }).q).toBe('warm wooden');
    expect(IdeasSearchBody.safeParse({ q: 'call 9876543210' }).success).toBe(false);
    expect(IdeasSearchBody.safeParse({ q: 'a' }).success).toBe(false);
    expect(IdeasSearchBody.safeParse({ q: 'x'.repeat(101) }).success).toBe(false);
    expect(IdeasSearchBody.safeParse({ q: 'kitchen', extra: 1 }).success).toBe(false);
  });
  it('caps related ideas at eight', async () => {
    const { RelatedIdeas } = await import('./ideas');
    const bad = {
      data: Array.from({ length: 9 }, () => ({})),
      seed_id: crypto.randomUUID(),
      tiers_used: [],
    };
    expect(RelatedIdeas.safeParse(bad).success).toBe(false);
  });
});
