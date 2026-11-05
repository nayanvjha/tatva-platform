import { Inject, Injectable } from '@nestjs/common';
import type { Chip, StudioChipList, StudioSuggestion, StudioSuggestList } from '@tatva/contracts';
import { dictionaryChips, phraseForm, type SearchChip } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { IdeasSearchService } from '../ideas/ideas-search.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

type Dictionary = Awaited<ReturnType<IdeasSearchService['loadDictionary']>>;

/** Kind priority for suggestions (D-TC-65): rooms, Studio categories, styles, trades, areas, tags. */
const PRIORITY: Record<StudioSuggestion['kind'], number> = {
  room: 0,
  studio_category: 1,
  style: 2,
  trade: 3,
  area: 4,
  material: 5,
  furniture: 6,
  lighting: 7,
  feature: 8,
  theme: 9,
  colour_family: 10,
};

interface Phrase {
  phrase: string;
  entry: StudioSuggestion;
}

/**
 * Studio search aids (Track C Part 4, TC4.3; D-TC-65 to D-TC-67). Suggestions come only from
 * Tatva's own word lists (the search dictionary with its 60 s cache, room labels and synonyms, and
 * active Studio category names); popular and related chips come only from rows J-37 precomputed.
 * No member text is read, stored or returned, and no count is ever served.
 */
@Injectable()
export class SearchAidsService {
  /** The phrase list per dictionary object, so it is rebuilt when the dictionary is (60 s). */
  private readonly phrases = new WeakMap<Dictionary, Promise<Phrase[]>>();

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly ideaSearch: IdeasSearchService,
  ) {}

  private async assertOn(): Promise<void> {
    const flag = await this.settings.get(SETTING.studioFeatures.key, SETTING.studioFeatures.schema);
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  /** `GET /studio/search/suggest?q=`: dictionary phrases starting with `q`, or with a word that does. */
  async suggest(q: string): Promise<StudioSuggestList> {
    await this.assertOn();
    const cfg = await this.settings.get(SETTING.studioSearch.key, SETTING.studioSearch.schema);
    const needle = phraseForm(q);
    if (!needle) return { data: [] };
    const list = await this.phraseList(await this.ideaSearch.loadDictionary());
    const best = new Map<string, Phrase>();
    for (const p of list) {
      if (!(p.phrase.startsWith(needle) || p.phrase.includes(` ${needle}`))) continue;
      const key = `${p.entry.kind}:${p.entry.slug}`;
      const seen = best.get(key);
      if (!seen || p.phrase.length < seen.phrase.length) best.set(key, p);
    }
    const ordered = [...best.values()].sort(
      (a, b) =>
        PRIORITY[a.entry.kind] - PRIORITY[b.entry.kind] ||
        a.phrase.length - b.phrase.length ||
        a.entry.label.localeCompare(b.entry.label),
    );
    return { data: ordered.slice(0, cfg.suggest_limit).map((p) => p.entry) };
  }

  /** `GET /studio/search/popular`: the chips J-37 stored, labelled now, inactive ones dropped. */
  async popular(): Promise<StudioChipList> {
    await this.assertOn();
    const stored = await this.settings.get(
      SETTING.studioSearchPopular.key,
      SETTING.studioSearchPopular.schema,
    );
    const known = dictionaryChips(await this.ideaSearch.loadDictionary());
    const data: Chip[] = [];
    for (const { key } of stored.chips) {
      const chip = known.get(key);
      if (chip && chip.kind !== 'area') data.push(chip);
    }
    return { data: data.slice(0, 12) };
  }

  /**
   * `GET /studio/search/related?chips=`: chips searched together with any given chip, from
   * `search_chip_pairs`, best count first, then key; never a given chip and never an inactive one.
   * A key the dictionary does not know answers 400.
   */
  async related(keys: readonly string[]): Promise<StudioChipList> {
    await this.assertOn();
    const known = dictionaryChips(await this.ideaSearch.loadDictionary());
    const unknown = keys.findIndex((k) => !known.has(k));
    if (unknown >= 0) {
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ field: `chips.${unknown}`, rule: 'unknown' }],
      });
    }
    const cfg = await this.settings.get(SETTING.studioSearch.key, SETTING.studioSearch.schema);
    if (cfg.related_limit === 0) return { data: [] };
    const given = [...new Set(keys)];
    const list = sql.join(
      given.map((k) => sql`${k}`),
      sql`, `,
    );
    const rows = (await this.db.db.execute(sql`
      SELECT other, max(count)::int AS n FROM (
        SELECT chip_b AS other, count FROM search_chip_pairs WHERE chip_a IN (${list})
        UNION ALL
        SELECT chip_a AS other, count FROM search_chip_pairs WHERE chip_b IN (${list})
      ) p
      WHERE other NOT IN (${list})
      GROUP BY other
      ORDER BY n DESC, other
      LIMIT 100`)) as unknown as { other: string; n: number }[];
    const data: SearchChip[] = [];
    for (const r of rows) {
      const chip = known.get(r.other);
      if (chip && chip.kind !== 'area') data.push(chip);
      if (data.length >= cfg.related_limit) break;
    }
    return { data };
  }

  private phraseList(dictionary: Dictionary): Promise<Phrase[]> {
    let cached = this.phrases.get(dictionary);
    if (!cached) {
      cached = this.buildPhrases(dictionary);
      this.phrases.set(dictionary, cached);
      void cached.catch(() => this.phrases.delete(dictionary));
    }
    return cached;
  }

  private async buildPhrases(dictionary: Dictionary): Promise<Phrase[]> {
    const out: Phrase[] = [];
    for (const [phrase, cands] of dictionary) {
      for (const { chip } of cands) {
        out.push({ phrase, entry: { kind: chip.kind, slug: chip.slug, label: chip.label } });
      }
    }
    const categories = (await this.db.db.execute(sql`
      SELECT slug::text AS slug, name FROM studio_categories WHERE status = 'active'`)) as unknown as {
      slug: string;
      name: string;
    }[];
    for (const c of categories) {
      out.push({
        phrase: phraseForm(c.name),
        entry: { kind: 'studio_category', slug: c.slug, label: c.name },
      });
    }
    return out.sort((a, b) => (a.phrase < b.phrase ? -1 : a.phrase > b.phrase ? 1 : 0));
  }
}
