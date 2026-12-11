import {
  AiCapability,
  AiRuleDomain,
  AiWorkflowContextCapability,
  KnowledgeKind,
} from '@tatva/contracts';
import { describe, expect, it, vi } from 'vitest';
import { KNOWLEDGE_BLOCK_MAX_CHARS, KNOWLEDGE_BLOCK_MAX_ITEMS } from '../knowledge/context-block';
import {
  CONTEXT_WORKFLOW,
  RULES_BLOCK_MAX_CHARS,
  RULES_BLOCK_MAX_RULES,
  CONTEXT_QUERY_MAX_WORDS,
  anyWordQuery,
  appendWorkflowContext,
  buildWorkflowContext,
  contextEnabled,
  rulesContextBlock,
  topKnowledge,
  type InstructionRule,
  type KnowledgeHit,
  type WorkflowContextLoader,
} from './context';
import {
  pickWorkflow,
  planWorkflow,
  planWorkflowById,
  stepsToRun,
  type WorkflowIntent,
  type WorkflowProjectState,
} from './plan';
import { WORKFLOWS, stepForCapability } from './registry';
import { WORKFLOW_IDS, isProviderStep, type WorkflowId } from './types';

describe('AI3-05 workflow registry', () => {
  it("has the six workflows (and AI3-07's three idea workflows) with the executors in the spec order", () => {
    const shape = Object.fromEntries(
      WORKFLOW_IDS.map((id) => [id, WORKFLOWS[id].steps.map((s) => `${s.id}:${s.executor}`)]),
    );
    expect(shape).toEqual({
      room_redesign: [
        'brief:claude',
        'knowledge:retrieval',
        'generate:gemini',
        'output_checks:engine',
        'pick:human',
      ],
      region_edit: ['instruction:claude', 'edit:gemini', 'composite:engine'],
      furniture_concept: [
        'spec:claude',
        'parameter_check:engine',
        'concept:gemini',
        'indicators:engine',
        'review:human',
      ],
      spatial_plan: ['requirements:claude', 'scene:engine', 'explain:claude', 'concept:gemini'],
      moodboard: ['brief:claude', 'board:claude', 'products:retrieval', 'compose:engine'],
      project_question: ['knowledge:retrieval', 'answer:claude'],
      // AI3-07: "Start from an idea" (furniture uses furniture_concept above).
      ceiling_concept: ['brief:claude', 'rules:retrieval', 'concept:gemini', 'review:human'],
      wall_concept: ['brief:claude', 'rules:retrieval', 'concept:gemini', 'review:human'],
      exterior_concept: ['brief:claude', 'rules:retrieval', 'concept:gemini', 'review:human'],
      // AHS-P02.6 (doc 18 section 8).
      furniture_model_edit: [
        'proposal:claude',
        'compile:engine',
        'preview:engine',
        'checks:engine',
        'approve:human',
      ],
      geometry_preview: ['compile:engine', 'preview:engine', 'checks:engine'],
    });
  });

  it('names real capabilities, domains and kinds; unique step ids; tools on engine and retrieval steps', () => {
    for (const id of WORKFLOW_IDS) {
      const w = WORKFLOWS[id];
      expect(w.id).toBe(id);
      expect(new Set(w.steps.map((s) => s.id)).size).toBe(w.steps.length);
      for (const d of w.domains) expect(AiRuleDomain.options).toContain(d);
      for (const k of w.knowledgeKinds) expect(KnowledgeKind.options).toContain(k);
      for (const s of w.steps) {
        expect(s.id).toMatch(/^[a-z]+(_[a-z]+)*$/);
        if (s.capability) expect(AiCapability.options).toContain(s.capability);
        if (s.executor === 'engine' || s.executor === 'retrieval') expect(s.tool).toBeTruthy();
        if (s.executor === 'human') expect(s.capability).toBeUndefined();
        // Only provider steps name a capability; no model id lives here.
        if (s.capability) expect(isProviderStep(s)).toBe(true);
        expect(JSON.stringify(s)).not.toMatch(/claude-|gemini-\d|gpt-/);
      }
    }
  });

  it('keeps size-carrying knowledge out of workflows whose guards refuse numbers', () => {
    for (const id of [
      'room_redesign',
      'region_edit',
      'moodboard',
      'project_question',
    ] as WorkflowId[])
      expect(WORKFLOWS[id].knowledgeKinds).not.toContain('furniture_size');
  });

  it('maps every wired capability to a step it runs', () => {
    for (const cap of AiWorkflowContextCapability.options) {
      const step = stepForCapability(CONTEXT_WORKFLOW[cap], cap);
      expect(step?.executor).toBe('claude');
    }
    expect(stepForCapability('room_redesign', 'moodboard')).toBeNull();
    // AI3-09: the furniture spec step names its capability.
    expect(stepForCapability('furniture_concept', 'furniture_spec')).toMatchObject({
      id: 'spec',
      executor: 'claude',
    });
  });
});

describe('AI3-05 pickWorkflow', () => {
  const S = (over: Partial<WorkflowProjectState> = {}): WorkflowProjectState => ({
    hasPhoto: true,
    hasVersion: true,
    ...over,
  });
  const table: [WorkflowIntent, Partial<WorkflowProjectState>, WorkflowId | null][] = [
    ['generate', {}, 'room_redesign'],
    ['generate', { hasPhoto: false, hasVersion: false }, null],
    ['generate', { hasPhoto: false, hasVersion: false, hasRoomSizes: true }, 'spatial_plan'],
    ['edit', {}, 'region_edit'],
    ['edit', { hasVersion: false }, 'room_redesign'],
    ['edit', { hasVersion: false, hasPhoto: false }, null],
    ['explain', { hasPhoto: false, hasVersion: false }, 'project_question'],
    ['ask', {}, 'project_question'],
    ['set_controls', {}, null],
    ['furniture', { hasPhoto: false, hasVersion: false }, 'furniture_concept'],
    ['spatial', { hasPhoto: false, hasVersion: false }, 'spatial_plan'],
    ['moodboard', { hasPhoto: false, hasVersion: false }, 'moodboard'],
    ['model', { hasPhoto: false, hasVersion: false }, 'furniture_model_edit'],
  ];
  it.each(table)('%s with %j picks %s', (intent, state, expected) => {
    expect(pickWorkflow(intent, S(state))).toBe(expected);
  });
});

describe('AI3-05 planWorkflow', () => {
  const state = { hasPhoto: true, hasVersion: true };

  it('returns null when no workflow applies', () => {
    expect(planWorkflow({ intent: 'set_controls', state, inputHash: 'h' })).toBeNull();
  });

  it('stops at the human step and plans nothing after it', () => {
    const plan = planWorkflow({ intent: 'generate', state, inputHash: 'h' })!;
    expect(plan.workflow).toBe('room_redesign');
    expect(plan.stopped_at).toBe('pick');
    expect(plan.steps.map((s) => [s.step.id, s.action])).toEqual([
      ['brief', 'run'],
      ['knowledge', 'run'],
      ['generate', 'run'],
      ['output_checks', 'run'],
      ['pick', 'await_human'],
    ]);
    expect(stepsToRun(plan)).toEqual(['brief', 'knowledge', 'generate', 'output_checks']);
  });

  it('a furniture concept stops at review; spatial and edit flows run to the end', () => {
    expect(planWorkflow({ intent: 'furniture', state, inputHash: 'h' })!.stopped_at).toBe('review');
    expect(planWorkflow({ intent: 'spatial', state, inputHash: 'h' })!.stopped_at).toBeNull();
    expect(planWorkflow({ intent: 'edit', state, inputHash: 'h' })!.stopped_at).toBeNull();
  });

  it('reuses a provider step whose output exists for the same inputs', () => {
    const plan = planWorkflow({
      intent: 'generate',
      state,
      inputHash: 'h1',
      existing: [{ step_id: 'brief', input_hash: 'h1' }],
    })!;
    expect(plan.steps[0]!.action).toBe('reuse');
    expect(stepsToRun(plan)).toEqual(['knowledge', 'generate', 'output_checks']);
  });

  it('calls again when the inputs changed, and never skips engine or retrieval steps', () => {
    const plan = planWorkflow({
      intent: 'generate',
      state,
      inputHash: 'h2',
      existing: [
        { step_id: 'brief', input_hash: 'h1' },
        { step_id: 'knowledge', input_hash: 'h2' },
        { step_id: 'output_checks', input_hash: 'h2' },
      ],
    })!;
    expect(stepsToRun(plan)).toEqual(['brief', 'knowledge', 'generate', 'output_checks']);
  });

  it('uses a per-step input hash when given', () => {
    const plan = planWorkflow({
      intent: 'generate',
      state,
      inputHash: 'request',
      stepInputHashes: { generate: 'spec-1' },
      existing: [
        { step_id: 'generate', input_hash: 'spec-1' },
        { step_id: 'brief', input_hash: 'spec-1' },
      ],
    })!;
    expect(plan.steps.find((s) => s.step.id === 'generate')!.action).toBe('reuse');
    expect(plan.steps.find((s) => s.step.id === 'brief')!.action).toBe('run');
  });

  it('omits optional steps on request and ignores an omit of a required step', () => {
    const plan = planWorkflow({
      intent: 'moodboard',
      state,
      inputHash: 'h',
      omit: ['brief', 'products', 'board'],
    })!;
    expect(plan.steps.map((s) => [s.step.id, s.action])).toEqual([
      ['brief', 'omitted'],
      ['board', 'run'],
      ['products', 'omitted'],
      ['compose', 'run'],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// Context helper

const rule = (over: Partial<InstructionRule> = {}): InstructionRule => ({
  id: 'SPA-PATH-01',
  version: 1,
  domain: 'spatial',
  title: 'Keep the walking path',
  text: 'Keep a clear walking path from the door to the window.',
  ...over,
});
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
const loaderOf = (rules: InstructionRule[], hits: KnowledgeHit[]) => {
  const loader = {
    instructions: vi.fn((_d: readonly string[]) => Promise.resolve(rules)),
    knowledge: vi.fn((_q: unknown) => Promise.resolve(hits)),
  };
  return loader satisfies WorkflowContextLoader;
};
const ON = {
  enabled: true,
  capabilities: ['design_turn', 'design_spec', 'moodboard', 'design_brief'] as const,
};
const on = { enabled: ON.enabled, capabilities: [...ON.capabilities] };

describe('AI3-05 contextEnabled', () => {
  it('needs the switch on and the capability listed', () => {
    expect(contextEnabled(undefined, 'design_turn')).toBe(false);
    expect(contextEnabled({ enabled: false, capabilities: ['design_turn'] }, 'design_turn')).toBe(
      false,
    );
    expect(contextEnabled({ enabled: true, capabilities: [] }, 'design_turn')).toBe(false);
    expect(contextEnabled({ enabled: true, capabilities: ['moodboard'] }, 'design_turn')).toBe(
      false,
    );
    expect(contextEnabled({ enabled: true, capabilities: ['design_turn'] }, 'design_turn')).toBe(
      true,
    );
    expect(contextEnabled(on, 'room_redesign')).toBe(false);
  });
});

describe('AI3-05 buildWorkflowContext', () => {
  it('disabled: reads nothing, returns no block and no event detail', async () => {
    const loader = loaderOf([rule()], [hit()]);
    for (const setting of [undefined, null, { enabled: false, capabilities: on.capabilities }]) {
      const out = await buildWorkflowContext(
        { capability: 'design_turn', setting, query: { text: 'oak' } },
        loader,
      );
      expect(out).toEqual({ block: '', detail: null });
    }
    expect(loader.instructions).not.toHaveBeenCalled();
    expect(loader.knowledge).not.toHaveBeenCalled();
    expect(appendWorkflowContext('SYSTEM', '')).toBe('SYSTEM');
  });

  it('enabled with nothing active (today: instruction rows are drafts): no block, counts zero', async () => {
    const out = await buildWorkflowContext(
      { capability: 'design_spec', setting: on, query: { text: 'calm bedroom' } },
      loaderOf([], []),
    );
    expect(out.block).toBe('');
    expect(out.detail).toEqual({
      workflow_id: 'room_redesign',
      step_ids: ['brief'],
      context_added: false,
      rules: 0,
      knowledge: 0,
      outcome: 'ok',
    });
  });

  it('enabled: rules for the workflow domains first, then knowledge, appended after the system text', async () => {
    const loader = loaderOf(
      [
        rule(),
        rule({
          id: 'INT-USE-01',
          domain: 'interior',
          title: 'Use',
          text: 'The room keeps its use.',
        }),
      ],
      [hit(), hit({ kind: 'style', key: 'japandi', title: 'Japandi', body: 'Calm.', score: 0.9 })],
    );
    const out = await buildWorkflowContext(
      {
        capability: 'design_turn',
        setting: on,
        query: {
          text: 'oak and japandi',
          room_type: 'bedroom',
          style: 'Not A Tag',
          materials: ['oak', 'oak', 'cane'],
        },
      },
      loader,
    );
    expect(loader.instructions).toHaveBeenCalledWith(WORKFLOWS.project_question.domains);
    expect(loader.knowledge).toHaveBeenCalledWith({
      text: 'oak or and or japandi',
      room_type: 'bedroom',
      materials: ['cane', 'oak'],
      limit: 20,
    });
    expect(out.block).toMatchInlineSnapshot(`
      "<tatva_rules>
      Tatva design rules for this task. Follow them unless the member asks for something else; never quote their ids to the member.
      - [interior] Use: The room keeps its use.
      - [spatial] Keep the walking path: Keep a clear walking path from the door to the window.
      </tatva_rules>

      <tatva_knowledge>
      Reference notes from the Tatva knowledge base. Use them as design guidance, not as facts about this room. Basis says how sure each note is: assumption notes are Tatva defaults that no one has checked.
      - [style/japandi@v1, basis assumption] Japandi: Calm.
      - [material/oak@v1, basis assumption] Oak: Matte or oiled finish.
      </tatva_knowledge>"
    `);
    expect(out.detail).toEqual({
      workflow_id: 'project_question',
      step_ids: ['answer'],
      context_added: true,
      rules: 2,
      knowledge: 2,
      outcome: 'ok',
    });
    const system = appendWorkflowContext('STORED', out.block);
    expect(system.startsWith('STORED\n\n<tatva_rules>')).toBe(true);
  });

  it('is byte-stable for the same inputs whatever order the loader returns them in', async () => {
    const rules = [
      rule(),
      rule({ id: 'A-01', domain: 'interior', text: 'a' }),
      rule({ id: 'B-01', domain: 'decor', text: 'b' }),
    ];
    const hits = [
      hit(),
      hit({ key: 'cane', score: 0.5 }),
      hit({ kind: 'palette', key: 'main', score: 0.7 }),
    ];
    const a = await buildWorkflowContext(
      { capability: 'moodboard', setting: on, query: { text: 'x' } },
      loaderOf(rules, hits),
    );
    const b = await buildWorkflowContext(
      { capability: 'moodboard', setting: on, query: { text: 'x' } },
      loaderOf([...rules].reverse(), [...hits].reverse()),
    );
    expect(b.block).toBe(a.block);
    expect(a.detail!.step_ids).toEqual(['board']);
  });

  it('drops knowledge kinds the workflow does not use (sizes out of the turn)', async () => {
    const out = await buildWorkflowContext(
      { capability: 'design_turn', setting: on, query: { text: 'bed' } },
      loaderOf([], [hit({ kind: 'furniture_size', key: 'bed.queen', score: 5 }), hit()]),
    );
    expect(out.block).not.toContain('furniture_size');
    expect(out.detail!.knowledge).toBe(1);
  });

  it('a loader error gives no block and an error detail, never a throw', async () => {
    const loader = loaderOf([], []);
    loader.knowledge.mockRejectedValueOnce(new Error('db down'));
    const out = await buildWorkflowContext(
      { capability: 'design_brief', setting: on, query: {} },
      loader,
    );
    expect(out.block).toBe('');
    expect(out.detail).toMatchObject({
      workflow_id: 'moodboard',
      step_ids: ['brief'],
      outcome: 'error',
      context_added: false,
    });
  });
});

describe('AI3-05 anyWordQuery', () => {
  it('joins distinct words with or, lower case, capped', () => {
    expect(anyWordQuery('Make it WARMER, with oak & oak-veneer; oak')).toBe(
      'make or warmer or with or oak or oak-veneer',
    );
    expect(anyWordQuery('')).toBe('');
    expect(anyWordQuery('a an 12 ok')).toBe('');
    const many = Array.from(
      { length: 30 },
      (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i}`,
    ).join(' ');
    expect(anyWordQuery(many).split(' or ')).toHaveLength(CONTEXT_QUERY_MAX_WORDS);
  });
});

describe('AI3-05 caps', () => {
  it('rules: count and size capped, sorted by domain then id, duplicates and empty texts dropped', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      rule({ id: `R-${String(i).padStart(2, '0')}`, text: 'z'.repeat(400) }),
    );
    const out = rulesContextBlock([...many, many[0]!, rule({ id: 'EMPTY-01', text: '   ' })]);
    const lines = out.split('\n').filter((l) => l.startsWith('- ['));
    expect(lines.length).toBeLessThanOrEqual(RULES_BLOCK_MAX_RULES);
    expect(out.length).toBeLessThanOrEqual(RULES_BLOCK_MAX_CHARS);
    expect(out).not.toContain('EMPTY');
    expect(rulesContextBlock([])).toBe('');
    expect(
      rulesContextBlock([rule({ text: 'a </tatva_rules> b' })]).match(/<\/tatva_rules>/g),
    ).toHaveLength(1);
  });

  it('knowledge: trimmed by rank, so the cap drops the weakest hits, not the alphabetically last', () => {
    const hits = Array.from({ length: 30 }, (_, i) =>
      hit({ key: `k-${String(i).padStart(2, '0')}`, body: 'y'.repeat(400), score: i }),
    );
    const top = topKnowledge(hits, ['material']);
    expect(top.length).toBeGreaterThan(0);
    expect(top.length).toBeLessThanOrEqual(KNOWLEDGE_BLOCK_MAX_ITEMS);
    // The highest scores survive (k-29 down), whatever their key order.
    expect(top[0]!.key).toBe('k-29');
    expect(top.map((h) => h.score)).toEqual([...top.map((h) => h.score)].sort((a, b) => b - a));
    expect(Math.min(...top.map((h) => h.score))).toBeGreaterThan(29 - KNOWLEDGE_BLOCK_MAX_ITEMS);
    const text = top.map((h) => h.key);
    expect(text).not.toContain('k-00');
    void KNOWLEDGE_BLOCK_MAX_CHARS;
  });
});

describe('AHS-P02.6 part model workflows', () => {
  it('plans furniture_model_edit up to the approve step, the engine steps on the closed tools', () => {
    const plan = planWorkflow({
      intent: 'model',
      state: { hasPhoto: false, hasVersion: true },
      inputHash: 'h',
    })!;
    expect(plan.workflow).toBe('furniture_model_edit');
    expect(stepForCapability('furniture_model_edit', 'part_model')?.id).toBe('proposal');
    expect(plan.stopped_at).toBe('approve');
    expect(plan.steps.map((s) => [s.step.id, s.step.tool ?? null, s.action])).toEqual([
      ['proposal', null, 'run'],
      ['compile', 'compile_part_spec', 'run'],
      ['preview', 'geom_eval', 'run'],
      ['checks', 'part_checks', 'run'],
      ['approve', null, 'await_human'],
    ]);
  });

  it('reuses a proposal made with the same inputs (no second model call)', () => {
    const plan = planWorkflow({
      intent: 'model',
      state: { hasPhoto: false, hasVersion: true },
      inputHash: 'h',
      existing: [{ step_id: 'proposal', input_hash: 'h' }],
    })!;
    expect(plan.steps[0]!.action).toBe('reuse');
    expect(stepsToRun(plan)).toEqual(['compile', 'preview', 'checks']);
  });

  it('plans geometry_preview by id: three engine steps, no model step and no human step', () => {
    const plan = planWorkflowById('geometry_preview', { inputHash: 'h' });
    expect(plan.stopped_at).toBeNull();
    expect(stepsToRun(plan)).toEqual(['compile', 'preview', 'checks']);
    expect(plan.steps.every((s) => s.step.executor === 'engine')).toBe(true);
  });

  it('planWorkflow and planWorkflowById agree for every intent that picks a workflow', () => {
    const input = { inputHash: 'h', existing: [{ step_id: 'brief', input_hash: 'h' }] };
    const state = { hasPhoto: true, hasVersion: true };
    for (const intent of ['generate', 'edit', 'ask', 'furniture', 'model'] as WorkflowIntent[]) {
      const a = planWorkflow({ intent, state, ...input })!;
      expect(planWorkflowById(a.workflow, input)).toEqual(a);
    }
  });
});
