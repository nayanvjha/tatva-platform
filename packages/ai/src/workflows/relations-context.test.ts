import { describe, expect, it, vi } from 'vitest';
import type { RelationContextItem } from '../knowledge/relations-block';
import {
  buildWorkflowContext,
  pickRelations,
  relationSubjects,
  RELATION_SUBJECTS_MAX,
  type KnowledgeHit,
  type RelationSubject,
  type WorkflowContextLoader,
} from './context';

/** IE-M4: relations in the workflow context, behind `ai.workflows.context` field `relations`. */
const hit = (over: Partial<KnowledgeHit> = {}): KnowledgeHit => ({
  kind: 'material',
  key: 'oak',
  version: 1,
  region: null,
  title: 'Oak',
  body: 'Matte or oiled finish.',
  basis: 'assumption',
  score: 0.5,
  ...over,
});
const rel = (over: Partial<RelationContextItem> = {}): RelationContextItem => ({
  subject_kind: 'material',
  subject_key: 'oak',
  predicate: 'pairs_with',
  object_kind: 'material',
  object_key: 'cane',
  object_text: null,
  maps_to_key: null,
  knowledge_type: 'design_recommendation',
  explanation: 'Oak pairs well with cane.',
  source: 'packages/core/src/design-knowledge.ts#MATERIAL_CARDS.oak',
  ...over,
});
const loaderOf = (hits: KnowledgeHit[], rels: RelationContextItem[] | Error) => ({
  instructions: vi.fn((_d: readonly string[]) => Promise.resolve([])),
  knowledge: vi.fn((_q: unknown) => Promise.resolve(hits)),
  relations: vi.fn((_s: readonly RelationSubject[]) =>
    rels instanceof Error ? Promise.reject(rels) : Promise.resolve(rels),
  ),
});
const on = { enabled: true, capabilities: ['design_turn' as const] };

describe('IE-M4 relations in buildWorkflowContext', () => {
  it('relations field absent or false: never reads relations, detail has no relations count', async () => {
    for (const setting of [on, { ...on, relations: false }]) {
      const loader = loaderOf([hit()], [rel()]);
      const out = await buildWorkflowContext(
        { capability: 'design_turn', setting, query: { text: 'oak', materials: ['oak'] } },
        loader satisfies WorkflowContextLoader,
      );
      expect(loader.relations).not.toHaveBeenCalled();
      expect(out.block).not.toContain('<tatva_relations>');
      expect(out.detail).not.toHaveProperty('relations');
    }
  });

  it('the main switch off wins over relations: true', async () => {
    const loader = loaderOf([hit()], [rel()]);
    const out = await buildWorkflowContext(
      {
        capability: 'design_turn',
        setting: { enabled: false, capabilities: ['design_turn'], relations: true },
        query: { text: 'oak' },
      },
      loader,
    );
    expect(out).toEqual({ block: '', detail: null });
    expect(loader.relations).not.toHaveBeenCalled();
  });

  it('on: reads the request and knowledge subjects, adds the block last with its explanations', async () => {
    const loader = loaderOf(
      [hit(), hit({ kind: 'style', key: 'japandi', title: 'Japandi', body: 'Calm.', score: 0.9 })],
      [
        rel(),
        rel({
          subject_kind: 'style',
          subject_key: 'japandi',
          predicate: 'suits_room',
          object_kind: 'workspace_room_type',
          object_key: 'living',
          maps_to_key: 'living',
          knowledge_type: 'style_preference',
          explanation: 'Japandi suits this room: living room.',
        }),
      ],
    );
    const out = await buildWorkflowContext(
      {
        capability: 'design_turn',
        setting: { ...on, relations: true },
        query: { text: 'oak bedroom', room_type: 'bedroom', materials: ['cane'] },
      },
      loader,
    );
    expect(loader.relations).toHaveBeenCalledWith([
      { kind: 'material', key: 'cane' },
      { kind: 'material', key: 'oak' },
      { kind: 'style', key: 'japandi' },
    ]);
    const parts = out.block.split('\n\n');
    expect(parts.at(-1)).toMatch(/^<tatva_relations>/);
    expect(out.block).toContain('Oak pairs well with cane.');
    // The living-room relation does not match a bedroom request.
    expect(out.block).not.toContain('suits_room');
    expect(out.detail).toMatchObject({ relations: 1, knowledge: 2, outcome: 'ok' });
  });

  it('a relations failure keeps rules and knowledge and counts zero relations', async () => {
    const loader = loaderOf([hit()], new Error('no table'));
    const out = await buildWorkflowContext(
      { capability: 'design_turn', setting: { ...on, relations: true }, query: { text: 'oak' } },
      loader,
    );
    expect(out.block).toContain('<tatva_knowledge>');
    expect(out.block).not.toContain('<tatva_relations>');
    expect(out.detail).toMatchObject({ relations: 0, knowledge: 1, outcome: 'ok' });
  });

  it('a loader without relations adds none', async () => {
    const { relations: _r, ...loader } = loaderOf([hit()], [rel()]);
    const out = await buildWorkflowContext(
      { capability: 'design_turn', setting: { ...on, relations: true }, query: { text: 'oak' } },
      loader,
    );
    expect(out.block).not.toContain('<tatva_relations>');
    expect(out.detail).toMatchObject({ relations: 0 });
  });

  it('a relation without an explanation never reaches the prompt', async () => {
    const loader = loaderOf([hit()], [rel({ explanation: ' ' })]);
    const out = await buildWorkflowContext(
      { capability: 'design_turn', setting: { ...on, relations: true }, query: { text: 'oak' } },
      loader,
    );
    expect(out.block).not.toContain('<tatva_relations>');
    expect(out.detail).toMatchObject({ relations: 0 });
  });
});

describe('IE-M4 relationSubjects and pickRelations', () => {
  it('dedupes, sorts, drops bad keys and caps the subjects', () => {
    const subjects = relationSubjects(
      { style: 'japandi', materials: ['oak', 'Bad Key', 'oak', ...'abcdefghij'.split('')] },
      [hit({ kind: 'palette', key: 'role.main' }), hit({ key: 'teak' })],
    );
    expect(subjects).toHaveLength(RELATION_SUBJECTS_MAX);
    expect(subjects.map((s) => `${s.kind}/${s.key}`)).toEqual(
      [...subjects.map((s) => `${s.kind}/${s.key}`)].sort(),
    );
    expect(subjects).not.toContainEqual({ kind: 'material', key: 'Bad Key' });
    expect(relationSubjects({}, [])).toEqual([]);
  });

  it('keeps suits_room only for the request room (workspace or general type)', () => {
    const room = rel({
      predicate: 'suits_room',
      object_kind: 'workspace_room_type',
      object_key: 'bedroom_master',
      maps_to_key: 'bedroom',
    });
    expect(pickRelations([rel(), room], undefined)).toEqual([rel()]);
    expect(pickRelations([room], 'bedroom')).toEqual([room]);
    expect(pickRelations([room], 'bedroom_master')).toEqual([room]);
    expect(pickRelations([room], 'kitchen')).toEqual([]);
  });
});
