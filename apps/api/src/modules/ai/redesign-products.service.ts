import { Inject, Injectable } from '@nestjs/common';
import {
  FITTED_CATEGORIES,
  MATCH_LABEL_NOTE,
  REDESIGN_PRODUCTS_MAX,
  REDESIGN_SHORTLIST_PER_CATEGORY,
  REDESIGN_SIMILAR_PER_CATEGORY,
  ROOM_TYPE_TO_REDESIGN_ROOM,
  CatalogueCategory,
  CatalogueColour,
  CatalogueMaterial,
  RedesignRoom,
  redesignCategories,
  redesignCategoryLabel,
  type RedesignBudget,
  type RedesignKeep,
  type RedesignProductLine,
  type RedesignProducts,
  type RedesignShortlist,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { CatalogueBrowseService } from '../catalogue/catalogue-browse.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';

/** What a redesign's products were matched on (stored as `room_redesign_matches`). */
export interface MatchSettings {
  room: RedesignRoom | null;
  categories: CatalogueCategory[];
  colour: CatalogueColour | null;
  material: CatalogueMaterial | null;
  maxWidthMm: number | null;
}

/** The products for one run: matched settings, chosen products and the photos sent (D-EC-1002). */
export interface PreparedProducts {
  match: MatchSettings;
  chosen: { productId: string; category: CatalogueCategory; imageFileId: string | null }[];
  /** Photos for the image model, in the order the instruction names them. */
  referenceFileIds: string[];
  /** Their categories, for `redesignProductSentence`. */
  referenceCategories: CatalogueCategory[];
}

interface MatchRow {
  room: string | null;
  categories: string[];
  colour: string | null;
  material: string | null;
  max_width_mm: number | null;
}

const pick = <T extends string>(list: readonly T[], v: string | null): T | null =>
  v !== null && (list as readonly string[]).includes(v) ? (v as T) : null;

/**
 * EC-010 product-aware redesign (TATVA-DOCS/36 Prompt 010). Products come only from the EC-006
 * browse service (the member rule plus a photo under a permission in force), so a card is always a
 * stored, visible record. A chosen product's photo goes to the model only when its permission
 * allows changes (D-EC-1002); "Exact product" is then read back from the run's stored reference
 * files, never from what was asked (spec 12.5 rule 2). No price is read (D-EC-0601).
 */
@Injectable()
export class RedesignProductsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly catalogue: CatalogueBrowseService,
  ) {}

  /** The room products are matched for: the person's choice, else the reading's room type. */
  static room(given: RedesignRoom | undefined, roomType: string | null): RedesignRoom | null {
    return given ?? (roomType ? (ROOM_TYPE_TO_REDESIGN_ROOM[roomType] ?? null) : null);
  }

  /** The style slug of a style id (products carry style slugs, EC-006). */
  private async styleSlug(styleId: string | undefined | null): Promise<string | null> {
    if (!styleId) return null;
    const [style] = await this.db.sql<{ slug: string }[]>`
      SELECT slug FROM styles WHERE id = ${styleId} AND status = 'active'`;
    if (!style) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.style_id', rule: 'unknown_style' }],
      });
    }
    return String(style.slug);
  }

  /** `GET /rooms/redesigns/shortlist` (EC-R-05b). */
  async shortlist(input: {
    roomType: string | null;
    room?: RedesignRoom;
    styleId?: string;
    budget?: RedesignBudget;
    keepFurniture?: boolean;
    colour?: CatalogueColour;
    material?: CatalogueMaterial;
    maxWidthMm?: number;
  }): Promise<RedesignShortlist> {
    await this.features.assertOn('product_matching');
    const room = RedesignProductsService.room(input.room, input.roomType);
    const categories = redesignCategories(
      room,
      input.budget ?? null,
      input.keepFurniture ? ['existing_furniture'] : [],
    );
    const found = await this.catalogue.matchForDesign({
      categories,
      style: await this.styleSlug(input.styleId),
      colour: input.colour ?? null,
      material: input.material ?? null,
      maxWidthMm: input.maxWidthMm ?? null,
      perCategory: REDESIGN_SHORTLIST_PER_CATEGORY,
    });
    return {
      room,
      room_needed: room === null,
      categories: categories.map((c) => ({
        category: c,
        label: redesignCategoryLabel(c),
        products: found.get(c) ?? [],
        without_product: FITTED_CATEGORIES.includes(c) ? 'concept' : 'approximation',
      })),
      max_products: REDESIGN_PRODUCTS_MAX,
      price_display: 'not_shown',
    };
  }

  /**
   * The products for a new run (start or revision), or null when matching is off and none were
   * asked for. Each chosen product must be a visible record with a permitted photo; its photo goes
   * to the model only when the permission allows changes.
   */
  async prepare(input: {
    productIds: readonly string[];
    match: MatchSettings;
    /** False when the ids carry over from an earlier redesign rather than being asked for now. */
    asked?: boolean;
  }): Promise<PreparedProducts | null> {
    if (!(await this.features.isOn('product_matching'))) {
      if (input.productIds.length > 0 && input.asked !== false) throw new ApiError('NOT_FOUND');
      return null;
    }
    const cards = await this.catalogue.cardsForDesign(input.productIds);
    // Asked for now: every one must be listed. Carried over: one no longer listed just drops out.
    if (input.asked !== false && cards.length !== input.productIds.length) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.product_ids', rule: 'not_a_listed_product' }],
      });
    }
    const photos = await this.catalogue.referencePhotos(cards.map((c) => c.id));
    const chosen = cards.slice(0, REDESIGN_PRODUCTS_MAX).map((c) => ({
      productId: c.id,
      category: c.category,
      imageFileId: photos.get(c.id) ?? null,
    }));
    const sent = chosen.filter((c) => c.imageFileId !== null);
    return {
      match: input.match,
      chosen,
      referenceFileIds: sent.map((c) => c.imageFileId!),
      referenceCategories: sent.map((c) => c.category),
    };
  }

  /** The settings and products of an earlier redesign, for a revision that keeps them. */
  async ofRun(runId: string): Promise<{ match: MatchSettings; productIds: string[] } | null> {
    const [m] = await this.db.sql<MatchRow[]>`
      SELECT room, categories, colour, material, max_width_mm FROM room_redesign_matches
       WHERE run_id = ${runId}`;
    if (!m) return null;
    const products = await this.db.sql<{ product_id: string }[]>`
      SELECT product_id FROM room_redesign_products WHERE run_id = ${runId} ORDER BY position`;
    return { match: this.settings(m), productIds: products.map((p) => p.product_id) };
  }

  /** Stores what was matched for a run; a replayed run already has its rows. */
  async record(runId: string, p: PreparedProducts): Promise<void> {
    await this.db.sql.begin(async (tx) => {
      const inserted = await tx`
        INSERT INTO room_redesign_matches (run_id, room, categories, colour, material, max_width_mm)
        VALUES (${runId}, ${p.match.room}, ${p.match.categories}, ${p.match.colour},
                ${p.match.material}, ${p.match.maxWidthMm})
        ON CONFLICT (run_id) DO NOTHING
        RETURNING run_id`;
      if (inserted.length === 0) return;
      for (const [i, c] of p.chosen.entries()) {
        await tx`
          INSERT INTO room_redesign_products (run_id, product_id, category, position, image_file_id)
          VALUES (${runId}, ${c.productId}, ${c.category}, ${i}, ${c.imageFileId})`;
      }
    });
  }

  /**
   * `GET /rooms/redesigns/{runId}/products` (EC-R-09). The caller has checked the run is the
   * member's. Labels (spec 2.1): `exact` only when the product's photo is in the run's stored
   * reference files; a chosen product whose photo was not sent is `similar`; every category with
   * no exact product lists up to two similar products by stored tags, or else one AI approximation
   * (a concept for fitted units). Products no longer listed are counted, never shown.
   */
  async products(runId: string): Promise<RedesignProducts> {
    await this.features.assertOn('product_matching');
    const [m] = await this.db.sql<(MatchRow & { reference_file_ids: string[] | string })[]>`
      SELECT mt.room, mt.categories, mt.colour, mt.material, mt.max_width_mm, a.reference_file_ids
        FROM room_redesign_matches mt JOIN ai_runs a ON a.id = mt.run_id
       WHERE mt.run_id = ${runId}`;
    if (!m) throw new ApiError('NOT_FOUND');
    const match = this.settings(m);
    const refs = new Set(
      Array.isArray(m.reference_file_ids)
        ? m.reference_file_ids
        : String(m.reference_file_ids).replace(/[{}]/g, '').split(',').filter(Boolean),
    );
    const chosen = await this.db.sql<
      { product_id: string; category: string; image_file_id: string | null }[]
    >`
      SELECT product_id, category, image_file_id FROM room_redesign_products
       WHERE run_id = ${runId} ORDER BY position`;
    const cards = new Map(
      (await this.catalogue.cardsForDesign(chosen.map((c) => c.product_id))).map((c) => [c.id, c]),
    );
    const lines: RedesignProductLine[] = [];
    const exactCategories = new Set<string>();
    for (const c of chosen) {
      const card = cards.get(c.product_id);
      if (!card) continue;
      const exact = c.image_file_id !== null && refs.has(c.image_file_id);
      if (exact) exactCategories.add(card.category);
      lines.push({
        label: exact ? 'exact' : 'similar',
        category: card.category,
        category_label: redesignCategoryLabel(card.category),
        product: card,
        note: MATCH_LABEL_NOTE[exact ? 'exact' : 'similar'],
      });
    }
    const open = match.categories.filter((c) => !exactCategories.has(c));
    const similar = await this.catalogue.matchForDesign({
      categories: open,
      style: null,
      colour: match.colour,
      material: match.material,
      maxWidthMm: match.maxWidthMm,
      perCategory: REDESIGN_SIMILAR_PER_CATEGORY,
      exclude: chosen.map((c) => c.product_id),
    });
    for (const c of open) {
      const found = similar.get(c) ?? [];
      const already = lines.some((l) => l.category === c);
      for (const f of found) {
        lines.push({
          label: 'similar',
          category: c,
          category_label: redesignCategoryLabel(c),
          product: f.card,
          note: MATCH_LABEL_NOTE.similar,
        });
      }
      if (found.length === 0 && !already) {
        const label = FITTED_CATEGORIES.includes(c) ? 'concept' : 'approximation';
        lines.push({
          label,
          category: c,
          category_label: redesignCategoryLabel(c),
          product: null,
          note: MATCH_LABEL_NOTE[label],
        });
      }
    }
    return {
      run_id: runId,
      room: match.room,
      lines,
      priced_lines: 0,
      unpriced_lines: lines.filter((l) => l.product !== null).length,
      total: null,
      price_display: 'not_shown',
      no_longer_listed: chosen.filter((c) => !cards.has(c.product_id)).length,
    };
  }

  /** The match settings a start stores (D-EC-1001). */
  settingsFor(input: {
    roomType: string | null;
    room?: RedesignRoom;
    budget: RedesignBudget | null;
    keep: readonly RedesignKeep[];
    colour?: CatalogueColour;
    material?: CatalogueMaterial;
    maxWidthMm?: number;
  }): MatchSettings {
    const room = RedesignProductsService.room(input.room, input.roomType);
    return {
      room,
      categories: redesignCategories(room, input.budget, input.keep),
      colour: input.colour ?? null,
      material: input.material ?? null,
      maxWidthMm: input.maxWidthMm ?? null,
    };
  }

  private settings(m: MatchRow): MatchSettings {
    return {
      room: pick(RedesignRoom.options, m.room),
      categories: (m.categories ?? []).filter((c): c is CatalogueCategory =>
        (CatalogueCategory.options as readonly string[]).includes(c),
      ),
      colour: pick(CatalogueColour.options, m.colour),
      material: pick(CatalogueMaterial.options, m.material),
      maxWidthMm: m.max_width_mm === null ? null : Number(m.max_width_mm),
    };
  }
}
