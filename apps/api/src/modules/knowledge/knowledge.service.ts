import { Inject, Injectable } from '@nestjs/common';
import type {
  KnowledgeItem,
  KnowledgeKind,
  KnowledgeSearchHit,
  KnowledgeSearchQuery,
} from '@tatva/contracts';
import {
  KNOWLEDGE_BOOST,
  KNOWLEDGE_COLUMNS,
  searchKnowledge,
  toKnowledgeItem,
  type DbHandle,
} from '@tatva/db';
import { DB } from '../../infra/infra.module';

// AI3-05: the columns, row mapper, boosts and search query live in `@tatva/db` so the worker runs
// the same retrieval; re-exported here for the staff service and older imports.
export { KNOWLEDGE_BOOST, KNOWLEDGE_COLUMNS, toKnowledgeItem };

type Raw = Record<string, unknown>;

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

  search(input: KnowledgeSearchQuery): Promise<KnowledgeSearchHit[]> {
    return searchKnowledge(this.db.sql, input);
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
