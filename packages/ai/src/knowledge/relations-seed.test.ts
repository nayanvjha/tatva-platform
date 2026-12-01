import { MATERIAL_CARDS } from '@tatva/core';
import {
  KnowledgeRelationEndKind,
  KnowledgeRelationPredicate,
  KnowledgeRelationType,
  STYLE_SPECS,
  knowledgeContentProblem,
} from '@tatva/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RELATION_SEED_ITEMS } from './relations-seed';

/** IE-M4: seed 103 equals RELATION_SEED_ITEMS, and every row traces to a platform list. */
const SEED = readFileSync(
  join(__dirname, '..', '..', '..', 'db', 'seeds', '103_knowledge_relations.sql'),
  'utf8',
);

function seedRows(): unknown[] {
  return [...SEED.matchAll(/^ {2}\('((?:[^']|'')*)'::jsonb\),?$/gm)].map(
    (m): unknown => JSON.parse(m[1]!.replace(/''/g, "'")) as unknown,
  );
}

describe('seed 103 equals RELATION_SEED_ITEMS', () => {
  it('has exactly the built rows, in order', () => {
    expect(seedRows()).toEqual(RELATION_SEED_ITEMS);
  });

  it('covers every material card and style spec, with one row per natural key', () => {
    const subjects = (kind: string) =>
      [
        ...new Set(
          RELATION_SEED_ITEMS.filter((r) => r.subject_kind === kind).map((r) => r.subject_key),
        ),
      ].sort();
    expect(subjects('material')).toEqual(Object.keys(MATERIAL_CARDS).sort());
    expect(subjects('style')).toEqual(STYLE_SPECS.map((s) => s.slug).sort());
    const keys = RELATION_SEED_ITEMS.map((r) =>
      [r.subject_kind, r.subject_key, r.predicate, r.object_kind, r.object_key, r.object_text].join(
        '|',
      ),
    );
    expect(new Set(keys).size).toBe(keys.length);
    // Five single relations per card plus its pairs; per style its rooms, materials and avoids.
    const cards = Object.values(MATERIAL_CARDS).length;
    const styles = STYLE_SPECS.reduce(
      (n, s) => n + s.best_room_types.length + s.materials.length + s.avoid.length,
      0,
    );
    const pairs = RELATION_SEED_ITEMS.filter((r) => r.predicate === 'pairs_with').length;
    expect(RELATION_SEED_ITEMS.length).toBe(cards * 5 + pairs + styles);
  });

  it('only uses platform lists: every source is packages/core or packages/contracts', () => {
    for (const r of RELATION_SEED_ITEMS) {
      expect(r.source).toMatch(
        /^packages\/(core\/src\/design-knowledge\.ts#MATERIAL_CARDS|contracts\/src\/style-specs\.ts#STYLE_SPECS)\.[a-z0-9-]+$/,
      );
    }
    expect(JSON.stringify(seedRows())).not.toMatch(/TATVA-DATA-ECOSYSTEM|material-taxonomy|drive/i);
  });

  it('gives each row a valid shape and an explanation in Tatva wording', () => {
    for (const r of RELATION_SEED_ITEMS) {
      const id = `${r.subject_kind}/${r.subject_key} ${r.predicate}`;
      expect(KnowledgeRelationEndKind.safeParse(r.subject_kind).success, id).toBe(true);
      expect(KnowledgeRelationPredicate.safeParse(r.predicate).success, id).toBe(true);
      expect(KnowledgeRelationType.safeParse(r.knowledge_type).success, id).toBe(true);
      // Exactly one of a linked object or free text.
      expect(Boolean(r.object_kind && r.object_key) !== Boolean(r.object_text), id).toBe(true);
      expect(knowledgeContentProblem(r.explanation), id).toBeNull();
      expect(r.explanation.length, id).toBeLessThanOrEqual(400);
      expect(r.explanation).toMatch(/[.!?]$/);
      // Material card relations are recommendations; style spec relations are preferences.
      expect(r.knowledge_type).toBe(
        r.subject_kind === 'material' ? 'design_recommendation' : 'style_preference',
      );
    }
    expect(SEED).not.toContain('—');
  });

  it('links a term to a material key only on an exact key or name match', () => {
    for (const r of RELATION_SEED_ITEMS.filter((x) => x.object_kind === 'material')) {
      expect(MATERIAL_CARDS[r.object_key!], `${r.subject_key} -> ${r.object_key}`).toBeDefined();
    }
    const oak = RELATION_SEED_ITEMS.filter(
      (r) => r.subject_key === 'oak' && r.predicate === 'pairs_with',
    );
    expect(oak.length).toBeGreaterThan(0);
  });
});
