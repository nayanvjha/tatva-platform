import { Inject, Injectable } from '@nestjs/common';
import type {
  DiscoveryMeta,
  ListProfessionalsQuery,
  ProfessionalCount,
  ProfessionalList,
  SearchProfessionalsBody,
} from '@tatva/contracts';
import { DISCOVERY_PAGE } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import type { Actor } from '../../common/access/access.guard';
import {
  ServerEventsService,
  type ServerEventActor,
} from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB, STORAGE } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { loadCards } from './cards';
import { filterMatch, suggestions, textMatch } from './match';
import { ORDERING_EXPLAINED } from './ordering';
import { countMatches, type DiscoveryFilter, pagePositions, setTextThresholds } from './query';

/** The structured part shared by the list query and the search body. */
interface Filters {
  category?: string | undefined;
  locality?: string[] | undefined;
  years_min?: number | undefined;
  count_only?: boolean | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}

/** PostgreSQL `query_canceled` (statement timeout). */
const QUERY_CANCELED = '57014';

/**
 * `GET /professionals` and `POST /professionals/search` (08 §2.5, P8-PLAN §5): the public scope,
 * the structured filters, the optional text and the published order, one signed cursor page at a
 * time. The first page carries `meta` and writes the search events; the text itself is never
 * logged, echoed or stored (13 §1.3).
 */
@Injectable()
export class DiscoveryService {
  private readonly cursorKey: Buffer | null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(ENV) env: Env,
    private readonly settings: SettingsService,
    private readonly events: ServerEventsService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : null;
  }

  list(actor: Actor | undefined, query: ListProfessionalsQuery) {
    return this.run(actor, query, null);
  }

  search(actor: Actor | undefined, body: SearchProfessionalsBody) {
    return this.run(actor, body, body.q);
  }

  private async run(
    actor: Actor | undefined,
    input: Filters,
    q: string | null,
  ): Promise<ProfessionalList | ProfessionalCount> {
    const key = this.cursorKey;
    // Locally the key may be unset (D-P8-54); deployed environments refuse to boot without it.
    if (!key) throw new ApiError('SERVICE_UNAVAILABLE');
    const [search, timeouts, launch] = await Promise.all([
      this.settings.get(SETTING.discoverySearch.key, SETTING.discoverySearch.schema),
      this.settings.get(SETTING.discoveryTimeouts.key, SETTING.discoveryTimeouts.schema),
      this.settings.get(SETTING.discoveryLaunch.key, SETTING.discoveryLaunch.schema),
    ]);
    const limit = input.limit ?? DISCOVERY_PAGE.default;
    const hash = inputHash({
      q,
      category: input.category ?? null,
      locality: input.locality ?? [],
      years_min: input.years_min ?? null,
    });
    const after = input.cursor && !input.count_only ? decodeCursor(key, input.cursor, hash) : null;

    const outcome = await this.read(timeouts.statement_ms, async (sql) => {
      const filter: DiscoveryFilter = {
        categoryId: input.category ? await categoryId(sql, input.category) : null,
        localityIds: input.locality ? await localityIds(sql, input.locality) : [],
        yearsMin: input.years_min ?? null,
        text: q
          ? {
              q,
              similarity: search.similarity_threshold,
              wordSimilarity: search.word_similarity_threshold,
            }
          : null,
        viewerId: actor?.kind === 'user' ? actor.userId : null,
      };
      if (filter.text) await setTextThresholds(sql, filter.text);
      if (input.count_only)
        return { kind: 'count', count: await countMatches(sql, filter) } as const;

      const { positions, total } = await pagePositions(sql, filter, after, limit);
      const page = positions.slice(0, limit);
      const last = page.at(-1);
      const next_cursor = positions.length > limit && last ? encodeCursor(key, last, hash) : null;
      const data = await loadCards(
        sql,
        this.storage,
        page.map((p) => p.id),
      );
      let meta: DiscoveryMeta | null = null;
      if (!after) {
        const result_count = total ?? (await countMatches(sql, filter));
        meta = {
          ordering_explained: ORDERING_EXPLAINED,
          result_count,
          match: filter.text ? await textMatch(sql, filter.text) : filterMatch(filter),
          suggestions:
            result_count === 0
              ? await suggestions(sql, filter, launch.min_public_per_category)
              : null,
        };
      }
      return { kind: 'page', list: { data, next_cursor, meta }, filter } as const;
    });

    if (outcome.kind === 'count') return { count: outcome.count };
    const { list, filter } = outcome;
    if (list.meta) await this.searchEvents(actor, filter, q, list.meta);
    return list;
  }

  /** A read-only transaction with the discovery statement timeout (D-P8-13); a timeout is 503. */
  private async read<T>(timeoutMs: number, work: (sql: Sql) => Promise<T>): Promise<T> {
    try {
      return (await this.db.sql.begin('read only', async (tx) => {
        await tx`SELECT set_config('statement_timeout', ${String(timeoutMs)}, true)`;
        return work(tx as unknown as Sql);
      })) as T;
    } catch (err) {
      if ((err as { code?: string }).code === QUERY_CANCELED) {
        throw new ApiError('SERVICE_UNAVAILABLE', {}, undefined, { 'Retry-After': '5' });
      }
      throw err;
    }
  }

  /** `search_performed` on the first page, and `search_no_results` at zero (13 §2.3.4). */
  private async searchEvents(
    actor: Actor | undefined,
    f: DiscoveryFilter,
    q: string | null,
    meta: DiscoveryMeta,
  ): Promise<void> {
    const who: ServerEventActor =
      actor?.kind === 'user' ? { userId: actor.userId, role: actor.activeRole } : { guest: true };
    const props = {
      query_length: q ? q.length : 0,
      ...meta.match,
      category_id: f.categoryId,
      locality_id: f.localityIds[0] ?? null,
      years_min: (f.yearsMin as 3 | 5 | 10 | null) ?? null,
      result_count: meta.result_count,
    };
    await this.db.db.transaction(async (tx) => {
      await this.events.write(tx, who, 'search_performed', props);
      if (meta.result_count === 0) {
        const s = meta.suggestions;
        await this.events.write(tx, who, 'search_no_results', {
          ...props,
          suggestion_count: (s?.related_categories.length ?? 0) + (s?.all_gurugram ? 1 : 0),
        });
      }
    });
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** An active category by id or slug; anything else is 400 (08 §2.5 "unknown slug"). */
async function categoryId(sql: Sql, value: string): Promise<string> {
  const [row] = UUID.test(value)
    ? await sql<
        { id: string }[]
      >`SELECT id FROM categories WHERE id = ${value} AND status = 'active'`
    : await sql<
        { id: string }[]
      >`SELECT id FROM categories WHERE slug = ${value} AND status = 'active'`;
  if (!row) throw unknown('category');
  return row.id;
}

/** Active Gurugram localities by id or slug, de-duplicated; any unknown one is 400. */
async function localityIds(sql: Sql, values: readonly string[]): Promise<string[]> {
  const ids = values.filter((v) => UUID.test(v));
  const slugs = values.filter((v) => !UUID.test(v));
  const rows = await sql<{ id: string; slug: string }[]>`
    SELECT id, slug FROM localities
     WHERE active AND (id = ANY(${ids}::uuid[]) OR slug = ANY(${slugs}::text[]))`;
  const idOf = new Map(rows.flatMap((r) => [[r.id, r.id] as const, [r.slug, r.id] as const]));
  if (values.some((v) => !idOf.has(v))) throw unknown('locality');
  // In the order given, so `matched_locality_id` is the first locality the caller chose.
  return [...new Set(values.map((v) => idOf.get(v)!))];
}

function unknown(field: 'category' | 'locality'): ApiError {
  return new ApiError('VALIDATION_FAILED', { fields: [{ path: field, rule: `unknown_${field}` }] });
}
