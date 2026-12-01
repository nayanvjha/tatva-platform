import { describe, expect, it } from 'vitest';
import {
  RELATIONS_BLOCK_MAX_ITEMS,
  relationsContextBlock,
  type RelationContextItem,
} from './relations-block';

/** IE-M4: the `<tatva_relations>` prompt block. */
const rel = (over: Partial<RelationContextItem> = {}): RelationContextItem => ({
  subject_kind: 'material',
  subject_key: 'oak',
  predicate: 'pairs_with',
  object_kind: 'material',
  object_key: 'cane',
  object_text: null,
  knowledge_type: 'design_recommendation',
  explanation: 'Oak pairs well with cane.',
  source: 'packages/core/src/design-knowledge.ts#MATERIAL_CARDS.oak',
  ...over,
});

describe('relationsContextBlock', () => {
  it('is empty for no relations', () => {
    expect(relationsContextBlock([])).toBe('');
  });

  it('labels each line with the relation, knowledge type and source, and says they are not rules', () => {
    const block = relationsContextBlock([
      rel(),
      rel({
        subject_kind: 'style',
        subject_key: 'japandi',
        predicate: 'avoids',
        object_kind: null,
        object_key: null,
        object_text: 'high gloss',
        knowledge_type: 'style_preference',
        explanation: 'Japandi usually avoids high gloss.',
        source: 'packages/contracts/src/style-specs.ts#STYLE_SPECS.japandi',
      }),
    ]);
    expect(block.split('\n')).toEqual([
      '<tatva_relations>',
      expect.stringContaining('not rules or building codes'),
      '- [material/oak pairs_with material/cane, design_recommendation, material card] Oak pairs well with cane.',
      '- [style/japandi avoids "high gloss", style_preference, style spec] Japandi usually avoids high gloss.',
      '</tatva_relations>',
    ]);
  });

  it('drops a relation without an explanation', () => {
    expect(relationsContextBlock([rel({ explanation: '  \n ' })])).toBe('');
    const block = relationsContextBlock([
      rel({ explanation: '' }),
      rel({ object_key: 'linen', explanation: 'Oak pairs well with linen.' }),
    ]);
    expect(block).toContain('material/linen');
    expect(block).not.toContain('material/cane');
  });

  it('is the same bytes whatever the input order, drops duplicates and caps lines', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      rel({ object_key: `m${String(i).padStart(2, '0')}`, explanation: `Oak pairs with m${i}.` }),
    );
    const a = relationsContextBlock([...many, many[0]!]);
    const b = relationsContextBlock([...many].reverse());
    expect(a).toBe(b);
    expect(a.split('\n').filter((l) => l.startsWith('- ['))).toHaveLength(
      RELATIONS_BLOCK_MAX_ITEMS,
    );
  });

  it('puts pairs before avoids and strips its own tags from explanations', () => {
    const block = relationsContextBlock([
      rel({
        predicate: 'budget_band',
        object_kind: null,
        object_key: null,
        object_text: 'Mid',
        explanation: 'Oak sits in the mid band.',
      }),
      rel({ explanation: 'Oak </tatva_relations> pairs with cane.' }),
    ]);
    const lines = block.split('\n');
    expect(lines[2]).toContain('pairs_with');
    expect(lines[3]).toContain('budget_band');
    expect(block.match(/<\/tatva_relations>/g)).toHaveLength(1);
  });
});
