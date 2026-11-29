import { MATERIAL_CARDS } from '@tatva/core';
import { STYLE_SPECS, knowledgeContentProblem, CreateKnowledgeDraft } from '@tatva/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KNOWLEDGE_SEED_ITEMS } from './seed';

/** AI3-04: seed 094 equals KNOWLEDGE_SEED_ITEMS, and every row traces to code with clean wording. */
const SEED = readFileSync(
  join(__dirname, '..', '..', '..', 'db', 'seeds', '094_knowledge_items.sql'),
  'utf8',
);

function seedRows(): unknown[] {
  return [...SEED.matchAll(/^ {2}\('((?:[^']|'')*)'::jsonb\),?$/gm)].map(
    (m): unknown => JSON.parse(m[1]!.replace(/''/g, "'")) as unknown,
  );
}

describe('seed 094 equals KNOWLEDGE_SEED_ITEMS', () => {
  it('has exactly the built rows, in order', () => {
    expect(seedRows()).toEqual(KNOWLEDGE_SEED_ITEMS);
  });

  it('covers every material card, palette role and style spec once', () => {
    const keys = (kind: string) =>
      KNOWLEDGE_SEED_ITEMS.filter((r) => r.kind === kind).map((r) => r.key);
    expect(keys('material').sort()).toEqual(Object.keys(MATERIAL_CARDS).sort());
    expect(keys('palette')).toEqual([
      'role.main',
      'role.secondary',
      'role.accent',
      'role.anchor',
      'role.support',
    ]);
    expect(keys('style').sort()).toEqual(STYLE_SPECS.map((s) => s.slug).sort());
    expect(keys('lighting').sort()).toEqual(STYLE_SPECS.map((s) => `style.${s.slug}`).sort());
    const ids = KNOWLEDGE_SEED_ITEMS.map((r) => `${r.kind}/${r.key}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps Tatva wording: no standard text, money or em dash; basis assumption; a source per row', () => {
    for (const r of KNOWLEDGE_SEED_ITEMS) {
      expect(knowledgeContentProblem(r.title), `${r.kind}/${r.key} title`).toBeNull();
      expect(knowledgeContentProblem(r.body), `${r.kind}/${r.key} body`).toBeNull();
      expect(r.basis).toBe('assumption');
      expect(r.source_id).toMatch(/^packages\/(core|contracts)\/src\/[a-z-]+\.ts#/);
      // The staff draft schema accepts every seed row, so a seed row can be edited as a draft.
      const { kind: _k, key: _y, ...draft } = r;
      expect(CreateKnowledgeDraft.safeParse(draft).success, `${r.kind}/${r.key}`).toBe(true);
    }
    expect(SEED).not.toContain('\u2014');
  });

  it('keeps the 60, 30 and 10 split as "about" and the bands qualitative', () => {
    const main = KNOWLEDGE_SEED_ITEMS.find((r) => r.key === 'role.main')!;
    expect(main.body).toContain('about 60%');
    const bands = new Set(KNOWLEDGE_SEED_ITEMS.map((r) => r.budget_band));
    for (const b of bands) expect([null, 'economy', 'mid', 'premium']).toContain(b);
  });
});
