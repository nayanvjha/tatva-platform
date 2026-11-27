import { Inject, Injectable } from '@nestjs/common';
import {
  CONCEPT_SIMILAR_PRODUCTS_MAX,
  ROOM_TYPE_TO_REDESIGN_ROOM,
  redesignCategories,
  redesignCategoryLabel,
  type CatalogueCategory,
  type CatalogueMaterial,
  type ConceptDirection,
  type ConceptSimilarProduct,
  type ConceptSimilarReason,
  type RoomType,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { DB } from '../../infra/infra.module';
import { CatalogueBrowseService } from '../catalogue/catalogue-browse.service';
import { pgArray } from '../ai/sql-values';
import { FeatureFlagsService } from '../settings/feature-flags.service';

/**
 * RR-7: the concept's material words (free slugs such as `teak` or `cane`, from the brief step)
 * read as catalogue materials. Only words that name one material plainly; anything else is not a
 * material match (so "similar" is never claimed on a guess).
 */
const MATERIAL_WORDS: Readonly<Record<string, CatalogueMaterial>> = {
  wood: 'solid_wood',
  teak: 'solid_wood',
  oak: 'solid_wood',
  walnut: 'solid_wood',
  sheesham: 'solid_wood',
  mango: 'solid_wood',
  rosewood: 'solid_wood',
  ash: 'solid_wood',
  veneer: 'veneer',
  laminate: 'laminate',
  plywood: 'plywood',
  cane: 'cane_rattan',
  rattan: 'cane_rattan',
  wicker: 'cane_rattan',
  bamboo: 'bamboo',
  brass: 'metal',
  copper: 'metal',
  iron: 'metal',
  steel: 'metal',
  metal: 'metal',
  glass: 'glass',
  marble: 'marble',
  stone: 'stone',
  granite: 'stone',
  kota: 'stone',
  slate: 'stone',
  ceramic: 'ceramic',
  terracotta: 'ceramic',
  linen: 'fabric',
  velvet: 'fabric',
  boucle: 'fabric',
  fabric: 'fabric',
  cotton: 'cotton',
  wool: 'wool',
  jute: 'jute',
  leather: 'leather',
};

/** The catalogue materials a concept names, in its order, without repeats (at most two). */
export function conceptMaterials(slugs: readonly string[] | undefined): CatalogueMaterial[] {
  const out: CatalogueMaterial[] = [];
  for (const slug of slugs ?? []) {
    const hit = slug
      .toLowerCase()
      .split('-')
      .map((w) => MATERIAL_WORDS[w])
      .find((m): m is CatalogueMaterial => m !== undefined);
    if (hit && !out.includes(hit)) out.push(hit);
    if (out.length === 2) break;
  }
  return out;
}

/**
 * The room's categories, narrowed to the furniture the concept names when it names any ("low
 * seating" names none; "a cane sofa" names the sofa). Fitted units are left out: a picture of an
 * idea is no basis for a kitchen or wardrobe that is made to measure.
 */
export function conceptCategories(
  room: RoomType | null,
  furniture: readonly string[] | undefined,
): CatalogueCategory[] {
  const redesignRoom = room ? (ROOM_TYPE_TO_REDESIGN_ROOM[room] ?? null) : null;
  const all = redesignCategories(redesignRoom, 'moderate', []);
  const words = (furniture ?? []).join(' ').toLowerCase();
  // The category's own word ("side_table" is "side table"), singular or plural, as a whole word.
  const named = all.filter((c) => new RegExp(`\\b${c.replace(/_/g, ' ')}s?\\b`).test(words));
  return named.length > 0 ? named : all;
}

/**
 * RR-7 "Similar products" for one concept, reusing the EC-010 match (`matchForDesign`: the member
 * rule, a photo under a permission in force, never the demo maker or demo sizes). On top of it:
 * - a product counts only when it shares the concept's style or one of its materials (the match
 *   only orders by them, so without this every sofa would be "similar");
 * - products from Tatva's own source are left out (today that source holds only the demo
 *   templates, "not products for sale");
 * - products whose every size is marked not available are left out.
 * Empty (never an error) while `catalogue` or `product_matching` is off.
 */
@Injectable()
export class ConceptProductsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly catalogue: CatalogueBrowseService,
  ) {}

  async similar(input: {
    room: RoomType | null;
    direction: ConceptDirection | null;
    styleSlug: string | null;
  }): Promise<ConceptSimilarProduct[]> {
    if (!(await this.features.isOn('catalogue'))) return [];
    if (!(await this.features.isOn('product_matching'))) return [];
    const style = input.direction?.style_slug ?? input.styleSlug ?? null;
    const materials = conceptMaterials(input.direction?.materials);
    if (!style && materials.length === 0) return [];
    const categories = conceptCategories(input.room, input.direction?.furniture_language);
    if (categories.length === 0) return [];

    const found = new Map<string, ConceptSimilarProduct>();
    const passes: (CatalogueMaterial | null)[] = materials.length > 0 ? materials : [null];
    for (const material of passes) {
      const byCategory = await this.catalogue.matchForDesign({
        categories,
        style,
        colour: null,
        material,
        maxWidthMm: null,
        perCategory: 2,
      });
      for (const [category, list] of byCategory) {
        for (const item of list) {
          const reasons = item.reasons.filter(
            (r): r is ConceptSimilarReason => r === 'style' || r === 'material',
          );
          if (reasons.length === 0) continue;
          if (item.card.data_state === 'unavailable' || item.card.data_state === 'discontinued')
            continue;
          const had = found.get(item.card.id);
          const merged = had ? [...new Set([...had.reasons, ...reasons])] : reasons;
          found.set(item.card.id, {
            label: 'similar',
            category,
            category_label: redesignCategoryLabel(category),
            reasons: merged.sort(),
            product: item.card,
          });
        }
      }
    }
    if (found.size === 0) return [];
    const real = await this.notTatvaOwn([...found.keys()]);
    // Products sharing both style and material first, then in the order the match gave them.
    return [...found.values()]
      .filter((p) => real.has(p.product.id))
      .sort((a, b) => b.reasons.length - a.reasons.length)
      .slice(0, CONCEPT_SIMILAR_PRODUCTS_MAX);
  }

  /** The ids whose source is not Tatva's own (the demo templates' source). */
  private async notTatvaOwn(ids: readonly string[]): Promise<Set<string>> {
    const rows = await this.db.sql<{ id: string }[]>`
      SELECT p.id FROM catalogue_products p JOIN catalogue_sources s ON s.id = p.source_id
       WHERE p.id = ANY(${pgArray(ids)}::uuid[]) AND s.kind <> 'tatva_own'`;
    return new Set(rows.map((r) => String(r.id)));
  }
}
