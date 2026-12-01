import {
  AiWorkflowContextCapability,
  type AiRuleDomain,
  type AiWorkflowsContextSetting,
  type KnowledgeSearchQuery,
} from '@tatva/contracts';
import {
  KNOWLEDGE_BLOCK_MAX_ITEMS,
  knowledgeContextBlock,
  type KnowledgeContextItem,
} from '../knowledge/context-block';
import { relationsContextBlock, type RelationContextItem } from '../knowledge/relations-block';
import { WORKFLOWS, stepForCapability } from './registry';
import type { WorkflowId } from './types';

/**
 * AI3-05: the one helper every Claude call site uses to add Tatva's rules and knowledge to its system
 * text. Pure apart from the loader the caller passes (the SQL loader is `sqlWorkflowContextLoader`
 * in `@tatva/db`, used by the API and the worker alike).
 *
 * Off (the seed): nothing is read and nothing changes. On for a capability: the active instruction
 * rules of its workflow's domains, then the best knowledge items for the request, as one block
 * appended after the stored system prompt. Rules come first because they only change when staff
 * promote a rule, so the cached prefix stays the same across requests of one workflow.
 */

/** Which workflow and step each wired capability runs in. */
export const CONTEXT_WORKFLOW: Readonly<Record<AiWorkflowContextCapability, WorkflowId>> = {
  design_turn: 'project_question',
  design_spec: 'room_redesign',
  moodboard: 'moodboard',
  design_brief: 'moodboard',
};

/** An active instruction rule (`ai_rules`, kind `instruction`). */
export interface InstructionRule {
  id: string;
  version: number;
  domain: AiRuleDomain;
  title: string;
  text: string;
}

export type KnowledgeHit = KnowledgeContextItem & { score: number };

/** IE-M4: a relation subject, `material/oak` or `style/japandi`. */
export interface RelationSubject {
  kind: 'material' | 'style';
  key: string;
}

export interface WorkflowContextLoader {
  instructions(domains: readonly AiRuleDomain[]): Promise<InstructionRule[]>;
  knowledge(query: KnowledgeSearchQuery): Promise<KnowledgeHit[]>;
  /**
   * IE-M4: the approved, `ai_retrieval` relations of these subjects. Optional, so a loader without
   * it simply adds no relations.
   */
  relations?(subjects: readonly RelationSubject[]): Promise<RelationContextItem[]>;
}

/** What the request is about, for retrieval. Member words must be redacted before they come here. */
export interface WorkflowContextQuery {
  text?: string;
  room_type?: string | null;
  style?: string | null;
  materials?: readonly string[];
  region?: string | null;
}

/** Recorded on `ai_run_events` (step `workflow_context`): ids and counts only, never the content. */
export interface WorkflowContextDetail {
  workflow_id: WorkflowId;
  step_ids: string[];
  context_added: boolean;
  rules: number;
  knowledge: number;
  /** IE-M4: relation lines added; present only when the relations field of the switch is on. */
  relations?: number;
  outcome: 'ok' | 'error';
}

export interface WorkflowContext {
  /** '' when nothing is added. */
  block: string;
  /** null when the switch is off for this capability (no event is written). */
  detail: WorkflowContextDetail | null;
}

export const RULES_BLOCK_MAX_RULES = 20;
export const RULES_BLOCK_MAX_TEXT = 300;
export const RULES_BLOCK_MAX_CHARS = 3_000;
/** Hits asked of the search before trimming by rank (the search's own maximum). */
export const CONTEXT_KNOWLEDGE_FETCH = 20;

const RULES_OPEN = '<tatva_rules>';
const RULES_CLOSE = '</tatva_rules>';
const RULES_INTRO =
  'Tatva design rules for this task. Follow them unless the member asks for something else; never quote their ids to the member.';

const TAG = /^[a-z0-9]+([_-][a-z0-9]+)*$/;
const tag = (v: string | null | undefined): string | undefined =>
  v && v.length <= 40 && TAG.test(v) ? v : undefined;

export function contextEnabled(
  setting: AiWorkflowsContextSetting | null | undefined,
  capability: string,
): capability is AiWorkflowContextCapability {
  const parsed = AiWorkflowContextCapability.safeParse(capability);
  return !!setting?.enabled && parsed.success && setting.capabilities.includes(parsed.data);
}

function flat(s: string, max: number): string {
  const t = s
    .replace(/<\/?\s*tatva_rules\s*>/gi, ' ')
    // eslint-disable-next-line no-control-regex -- removing control characters is the point
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/**
 * The rules block, or '' for none. Sorted by domain, id and version (the same rules give the same
 * bytes whatever order they were read in); duplicates dropped; at most `RULES_BLOCK_MAX_RULES`
 * rules and `RULES_BLOCK_MAX_CHARS` characters.
 */
export function rulesContextBlock(rules: readonly InstructionRule[]): string {
  const seen = new Set<string>();
  const sorted = [...rules]
    .sort(
      (a, b) =>
        (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) ||
        a.version - b.version,
    )
    .filter((r) => {
      const k = `${r.id}@v${r.version}`;
      if (seen.has(k) || !flat(r.text, RULES_BLOCK_MAX_TEXT)) return false;
      seen.add(k);
      return true;
    });
  const lines: string[] = [];
  let size = RULES_OPEN.length + RULES_INTRO.length + RULES_CLOSE.length + 2;
  for (const r of sorted.slice(0, RULES_BLOCK_MAX_RULES)) {
    const line = `- [${r.domain}] ${flat(r.title, 120)}: ${flat(r.text, RULES_BLOCK_MAX_TEXT)}`;
    if (size + line.length + 1 > RULES_BLOCK_MAX_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  if (!lines.length) return '';
  return [RULES_OPEN, RULES_INTRO, ...lines, RULES_CLOSE].join('\n');
}

/**
 * The knowledge items to show, chosen by rank: kinds outside the workflow's list are dropped, the
 * rest sorted by score (ties on kind, key, region, version), and the lowest-ranked removed until
 * `knowledgeContextBlock` keeps every one (its own caps drop by sort order, not by rank).
 */
export function topKnowledge(
  hits: readonly KnowledgeHit[],
  kinds: readonly string[],
): KnowledgeHit[] {
  const allowed = new Set(kinds);
  const ranked = hits
    .filter((h) => allowed.has(h.kind))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) ||
        (a.region ?? '').localeCompare(b.region ?? '') ||
        a.version - b.version,
    );
  const unique: KnowledgeHit[] = [];
  const seen = new Set<string>();
  for (const h of ranked) {
    const k = `${h.kind}/${h.key}:${h.region ?? ''}@${h.version}`;
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(h);
  }
  const picked = unique.slice(0, KNOWLEDGE_BLOCK_MAX_ITEMS);
  const lineCount = (items: KnowledgeHit[]) =>
    knowledgeContextBlock(items)
      .split('\n')
      .filter((l) => l.startsWith('- [')).length;
  while (picked.length && lineCount(picked) < picked.length) picked.pop();
  return picked;
}

export const CONTEXT_QUERY_MAX_WORDS = 12;

/**
 * The search text for a request: its distinct words (letters, three or more) joined with `or`, so
 * an item matching any of them is found and `ts_rank` puts items matching more of them first. The
 * AI3-04 search reads plain words as "all of them", which a member's sentence almost never meets.
 * The search drops stop words itself.
 */
export function anyWordQuery(text: string): string {
  const words = text.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const t = w.replace(/^-+|-+$/g, '');
    if (t.length < 3 || t === 'or' || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length === CONTEXT_QUERY_MAX_WORDS) break;
  }
  return out.join(' or ');
}

export const RELATION_SUBJECTS_MAX = 8;

/**
 * IE-M4: the subjects whose relations to read: the request's style and materials, then the style
 * and material knowledge items chosen for the block. Deduplicated, sorted, at most
 * `RELATION_SUBJECTS_MAX`.
 */
export function relationSubjects(
  query: { style?: string; materials?: readonly string[] },
  items: readonly KnowledgeContextItem[],
): RelationSubject[] {
  const out = new Map<string, RelationSubject>();
  const add = (kind: RelationSubject['kind'], key: string | undefined) => {
    if (key && TAG.test(key) && key.length <= 80) out.set(`${kind}/${key}`, { kind, key });
  };
  add('style', query.style);
  for (const m of query.materials ?? []) add('material', m);
  for (const i of items) if (i.kind === 'style' || i.kind === 'material') add(i.kind, i.key);
  return [...out.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, RELATION_SUBJECTS_MAX)
    .map(([, v]) => v);
}

/**
 * IE-M4: the relations worth showing. A `suits_room` relation is kept only for the request's own
 * room (matching the workspace or the general room type), and dropped when no room is known.
 */
export function pickRelations(
  relations: readonly RelationContextItem[],
  roomType: string | undefined,
): RelationContextItem[] {
  return relations.filter(
    (r) =>
      r.predicate !== 'suits_room' ||
      (!!roomType && (r.object_key === roomType || r.maps_to_key === roomType)),
  );
}

/** The system text with the block in its fixed place (after the stored system prompt). */
export function appendWorkflowContext(system: string, block: string): string {
  return block ? `${system}\n\n${block}` : system;
}

/**
 * Builds the context for one call. Never throws: a loader error gives no block and an `error`
 * detail, so the model call goes ahead exactly as it would with the switch off.
 */
export async function buildWorkflowContext(
  input: {
    capability: string;
    setting: AiWorkflowsContextSetting | null | undefined;
    query: WorkflowContextQuery;
  },
  loader: WorkflowContextLoader,
): Promise<WorkflowContext> {
  if (!contextEnabled(input.setting, input.capability)) return { block: '', detail: null };
  const workflowId = CONTEXT_WORKFLOW[input.capability];
  const workflow = WORKFLOWS[workflowId];
  const step = stepForCapability(workflowId, input.capability);
  const stepIds = step ? [step.id] : [];
  const q = input.query;
  const text = anyWordQuery(q.text ?? '');
  const materials = [...new Set((q.materials ?? []).map(tag).filter((m): m is string => !!m))]
    .sort()
    .slice(0, 8);
  const search: KnowledgeSearchQuery = {
    text,
    ...(tag(q.room_type) ? { room_type: tag(q.room_type) } : {}),
    ...(tag(q.style) ? { style: tag(q.style) } : {}),
    ...(materials.length ? { materials } : {}),
    ...(q.region && /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/.test(q.region) ? { region: q.region } : {}),
    limit: CONTEXT_KNOWLEDGE_FETCH,
  };
  try {
    const [rules, hits] = await Promise.all([
      loader.instructions(workflow.domains),
      loader.knowledge(search),
    ]);
    const rulesBlock = rulesContextBlock(rules);
    const items = topKnowledge(hits, workflow.knowledgeKinds);
    const knowledgeBlock = knowledgeContextBlock(items);
    // IE-M4: relations are read on their own, so a relation failure never removes rules or knowledge.
    let relationsBlock = '';
    const relationsOn = input.setting?.relations === true;
    if (relationsOn && loader.relations) {
      const subjects = relationSubjects(search, knowledgeBlock ? items : []);
      if (subjects.length) {
        try {
          const rels = pickRelations(await loader.relations(subjects), search.room_type);
          relationsBlock = relationsContextBlock(rels);
        } catch {
          relationsBlock = '';
        }
      }
    }
    const block = [rulesBlock, knowledgeBlock, relationsBlock].filter(Boolean).join('\n\n');
    const ruleCount = rulesBlock
      ? rulesBlock.split('\n').filter((l) => l.startsWith('- [')).length
      : 0;
    return {
      block,
      detail: {
        workflow_id: workflowId,
        step_ids: stepIds,
        context_added: block.length > 0,
        rules: ruleCount,
        knowledge: knowledgeBlock ? items.length : 0,
        ...(relationsOn
          ? {
              relations: relationsBlock
                ? relationsBlock.split('\n').filter((l) => l.startsWith('- [')).length
                : 0,
            }
          : {}),
        outcome: 'ok',
      },
    };
  } catch {
    return {
      block: '',
      detail: {
        workflow_id: workflowId,
        step_ids: stepIds,
        context_added: false,
        rules: 0,
        knowledge: 0,
        ...(input.setting?.relations === true ? { relations: 0 } : {}),
        outcome: 'error',
      },
    };
  }
}
