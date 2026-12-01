import {
  AiRuleInstructionValue,
  AiWorkflowsContextSetting,
  KnowledgeSearchQuery,
  type AiRuleDomain,
  type KnowledgeItem,
  type KnowledgeKind,
  type KnowledgeRelationEndKind,
  type KnowledgeRelationPredicate,
  type KnowledgeRelationType,
  type KnowledgeSearchHit,
} from '@tatva/contracts';
import type { Sql } from 'postgres';

/**
 * AI3-05: the SQL the workflow context helper (`buildWorkflowContext` in `@tatva/ai`) reads through,
 * shared by the API (`tatva_app`) and the worker's AI jobs (`tatva_ai`); both roles read `settings`,
 * `ai_rules` and `knowledge_items` (migrations 0088 and 0089). Reads only; no member data.
 */

type Raw = Record<string, unknown>;

const json = (v: unknown): Record<string, unknown> =>
  (typeof v === 'string' ? JSON.parse(v) : (v ?? {})) as Record<string, unknown>;
const strings = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

export const KNOWLEDGE_COLUMNS = `k.id, k.kind::text AS kind, k.key, k.region, k.version, k.title,
  k.body, k.value, k.basis::text AS basis, k.source_id, k.tags, k.room_types, k.styles,
  k.materials, k.budget_band`;

export function toKnowledgeItem(r: Raw): KnowledgeItem {
  return {
    id: r.id as string,
    kind: r.kind as KnowledgeKind,
    key: r.key as string,
    region: (r.region as string | null) ?? null,
    version: Number(r.version),
    title: r.title as string,
    body: r.body as string,
    value: json(r.value),
    basis: r.basis as KnowledgeItem['basis'],
    source_id: (r.source_id as string | null) ?? null,
    tags: strings(r.tags),
    room_types: strings(r.room_types),
    styles: strings(r.styles),
    materials: strings(r.materials),
    budget_band: (r.budget_band as KnowledgeItem['budget_band']) ?? null,
  };
}

/**
 * Filter boosts added to `ts_rank` (which is mostly below 1 for these short rows). Small on
 * purpose: they reorder text matches, they do not outrank a clearly better text match. A row with
 * empty arrays gets no boost and no penalty.
 */
export const KNOWLEDGE_BOOST = {
  room_type: 0.1,
  style: 0.1,
  /** Per shared material, at most three counted. */
  material: 0.05,
  budget_band: 0.05,
  region: 0.05,
} as const;

/**
 * AI3-04 knowledge search (moved here in AI3-05 so the worker runs the same query as the API).
 *
 * Reads only `active` rows. With words (`websearch_to_tsquery`, english), a row must match them and
 * ranks by `ts_rank` plus the filter boosts. With no usable words (empty, spaces or only stop words
 * such as "the"), rows that match at least one filter rank by the boosts alone; with neither, the
 * result is empty. `kind` is a hard filter. Region: general rows always, plus rows of the asked
 * region (boosted). Ties break on kind, key, version, so ranking is stable.
 */
export async function searchKnowledge(
  sql: Sql,
  input: KnowledgeSearchQuery,
): Promise<KnowledgeSearchHit[]> {
  const q = KnowledgeSearchQuery.parse(input);
  const text = q.text.trim();
  const materials = [...new Set(q.materials ?? [])];
  const hasFilter = Boolean(
    q.room_type || q.style || materials.length || q.budget_band || q.region,
  );
  if (!text && !hasFilter) return [];
  const none = sql``;
  const roomHit = q.room_type ? sql`${q.room_type} = ANY(k.room_types)` : sql`false`;
  const styleHit = q.style ? sql`${q.style} = ANY(k.styles)` : sql`false`;
  const shared = materials.length
    ? sql`least(3, cardinality(ARRAY(SELECT unnest(k.materials) INTERSECT SELECT unnest(${materials}::text[]))))`
    : sql`0`;
  const bandHit = q.budget_band ? sql`k.budget_band = ${q.budget_band}` : sql`false`;
  const regionHit = q.region ? sql`k.region = ${q.region}` : sql`false`;
  const rows = await sql<Raw[]>`
    WITH q AS (SELECT websearch_to_tsquery('english'::regconfig, ${text}) AS q)
    SELECT ${sql.unsafe(KNOWLEDGE_COLUMNS)},
           (CASE WHEN numnode(q.q) > 0 THEN ts_rank(k.tsv, q.q) ELSE 0 END
            + CASE WHEN ${roomHit} THEN ${KNOWLEDGE_BOOST.room_type}::float8 ELSE 0 END
            + CASE WHEN ${styleHit} THEN ${KNOWLEDGE_BOOST.style}::float8 ELSE 0 END
            + ${KNOWLEDGE_BOOST.material}::float8 * ${shared}
            + CASE WHEN ${bandHit} THEN ${KNOWLEDGE_BOOST.budget_band}::float8 ELSE 0 END
            + CASE WHEN ${regionHit} THEN ${KNOWLEDGE_BOOST.region}::float8 ELSE 0 END
           )::float8 AS score
      FROM knowledge_items k CROSS JOIN q
     WHERE k.status = 'active'
       ${q.kind ? sql`AND k.kind = ${q.kind}::knowledge_kind` : none}
       AND (k.region IS NULL ${q.region ? sql`OR k.region = ${q.region}` : none})
       AND CASE WHEN numnode(q.q) > 0 THEN k.tsv @@ q.q
                ELSE (${roomHit} OR ${styleHit} OR ${shared} > 0 OR ${bandHit} OR ${regionHit}) END
     ORDER BY score DESC, k.kind, k.key, k.version
     LIMIT ${q.limit}`;
  return rows.map((r) => ({ ...toKnowledgeItem(r), score: Number(r.score) }));
}

/** An active instruction rule as the context helper reads it. */
export interface ActiveInstructionRule {
  id: string;
  version: number;
  domain: AiRuleDomain;
  title: string;
  text: string;
}

/**
 * The active `instruction` rows of the given domains. A row whose value is not `{ text }` is left
 * out (the staff route only stores that shape; this keeps a hand-edited row from reaching a prompt).
 */
export async function activeInstructionRules(
  sql: Sql,
  domains: readonly AiRuleDomain[],
): Promise<ActiveInstructionRule[]> {
  if (!domains.length) return [];
  const rows = await sql<
    { id: string; version: number; domain: AiRuleDomain; title: string; value: unknown }[]
  >`
    SELECT id, version, domain::text AS domain, title, value FROM ai_rules
     WHERE kind = 'instruction' AND status = 'active'
       AND domain::text = ANY(${[...domains]}::text[])
     ORDER BY domain, id, version`;
  return rows.flatMap((r) => {
    const v = AiRuleInstructionValue.safeParse(json(r.value));
    return v.success
      ? [
          {
            id: r.id,
            version: Number(r.version),
            domain: r.domain,
            title: r.title,
            text: v.data.text,
          },
        ]
      : [];
  });
}

/** IE-M4: a relation as the context helper reads it (`relationsContextBlock` in `@tatva/ai`). */
export interface PromptRelation {
  subject_kind: KnowledgeRelationEndKind;
  subject_key: string;
  predicate: KnowledgeRelationPredicate;
  object_kind: KnowledgeRelationEndKind | null;
  object_key: string | null;
  object_text: string | null;
  maps_to_key: string | null;
  knowledge_type: KnowledgeRelationType;
  explanation: string;
  source: string;
}

/** Rows read per call at most (the block shows far fewer). */
export const PROMPT_RELATIONS_MAX = 200;

/**
 * IE-M4: the relations of the given subjects that may enter a prompt: `approved`, use scope
 * `ai_retrieval`, with an explanation. Exact subject match, sorted, capped.
 */
export async function promptRelations(
  sql: Sql,
  subjects: readonly { kind: string; key: string }[],
): Promise<PromptRelation[]> {
  if (!subjects.length) return [];
  const refs = subjects.map((s) => `${s.kind}/${s.key}`);
  return sql<PromptRelation[]>`
    SELECT subject_kind, subject_key, predicate, object_kind, object_key, object_text, maps_to_key,
           knowledge_type, explanation, source
      FROM knowledge_relations
     WHERE review_state = 'approved' AND use_scope = 'ai_retrieval'
       AND length(btrim(explanation)) > 0
       AND subject_kind || '/' || subject_key = ANY(${refs}::text[])
     ORDER BY subject_kind, subject_key, predicate, object_kind NULLS LAST, object_key NULLS LAST,
              object_text NULLS LAST
     LIMIT ${PROMPT_RELATIONS_MAX}`.then((rows) => [...rows]);
}

/** The loader `buildWorkflowContext` takes, over one connection. */
export function sqlWorkflowContextLoader(sql: Sql) {
  return {
    instructions: (domains: readonly AiRuleDomain[]) => activeInstructionRules(sql, domains),
    knowledge: (query: KnowledgeSearchQuery) => searchKnowledge(sql, query),
    relations: (subjects: readonly { kind: string; key: string }[]) =>
      promptRelations(sql, subjects),
  };
}

/** `ai.workflows.context`; null when absent or not the expected shape (treated as off). */
export async function readWorkflowContextSetting(
  sql: Sql,
): Promise<AiWorkflowsContextSetting | null> {
  const [row] = await sql<{ value: unknown }[]>`
    SELECT value FROM settings WHERE key = 'ai.workflows.context'`;
  if (!row) return null;
  const parsed = AiWorkflowsContextSetting.safeParse(json(row.value));
  return parsed.success ? parsed.data : null;
}

/**
 * One `ai_run_events` row for a run that went through the helper (step `workflow_context`): the
 * workflow id, step ids and counts, never the block text. The timing is the context build's, which
 * runs before the model call (the API writes the row after its run row exists). Never throws.
 */
export async function recordWorkflowContextEvent(
  sql: Sql,
  runId: string,
  timing: { startedAt: number; latencyMs: number },
  detail: { outcome: string } & Record<string, unknown>,
): Promise<boolean> {
  try {
    await sql`
      INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
      VALUES (${runId}, 'workflow_context', ${new Date(timing.startedAt).toISOString()}::timestamptz,
              ${new Date(timing.startedAt + Math.max(0, timing.latencyMs)).toISOString()}::timestamptz,
              ${detail.outcome}, ${Math.max(0, Math.round(timing.latencyMs))}, ${JSON.stringify(detail)}::jsonb)`;
    return true;
  } catch {
    return false;
  }
}
