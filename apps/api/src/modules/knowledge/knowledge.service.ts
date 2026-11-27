import { Inject, Injectable } from '@nestjs/common';
import {
  KnowledgeSearchQuery,
  type KnowledgeItem,
  type KnowledgeKind,
  type KnowledgeSearchHit,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { DB } from '../../infra/infra.module';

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
    kind: r.kind as KnowledgeItem['kind'],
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
 * AI3-04 knowledge engine: retrieval for AI workflows (the AI3-05 router's `lookup_knowledge`
 * tool) and staff. Internal: no member route.
 *
 * `search` reads only `active` rows. With words (`websearch_to_tsquery`, english), a row must
 * match them and ranks by `ts_rank` plus the filter boosts. With no usable words (empty, spaces or
 * only stop words such as "the"), rows that match at least one filter rank by the boosts alone;
 * with neither, the result is empty. `kind` is a hard filter. Region: general rows always, plus
 * rows of the asked region (boosted). Ties break on kind, key, version, so ranking is stable.
 *
 * pgvector is not used. Trigger to add it: a retrieval eval shows full-text misses (items a
 * member's words should find that `tsv` does not), most likely once the knowledge or catalogue
 * grows past what keyword search covers.
 */
@Injectable()
export class KnowledgeService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async search(input: KnowledgeSearchQuery): Promise<KnowledgeSearchHit[]> {
    const q = KnowledgeSearchQuery.parse(input);
    const sql = this.db.sql;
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

  /**
   * The active item for (kind, key): the asked region's version when there is one, else the
   * general one; null when neither is active.
   */
  async get(
    kind: KnowledgeKind,
    key: string,
    region: string | null = null,
  ): Promise<KnowledgeItem | null> {
    const sql = this.db.sql;
    const [r] = await sql<Raw[]>`
      SELECT ${sql.unsafe(KNOWLEDGE_COLUMNS)} FROM knowledge_items k
       WHERE k.status = 'active' AND k.kind = ${kind}::knowledge_kind AND k.key = ${key}
         AND (k.region IS NULL OR k.region = ${region})
       ORDER BY (k.region IS NULL) ASC
       LIMIT 1`;
    return r ? toKnowledgeItem(r) : null;
  }
}
