import { Inject, Injectable } from '@nestjs/common';
import {
  AUTO_STYLE_CARD,
  STYLE_SLUGS,
  StyleSpec,
  swatchLabel,
  type WorkspaceStyleList,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { DB } from '../../infra/infra.module';

/** A style the workspace can use for a generation. */
export interface ResolvedStyle {
  id: string;
  name: string;
  /** The spec slug, or null for an older active style without a spec. */
  slug: string | null;
}

const order = (slug: string) => {
  const i = (STYLE_SLUGS as readonly string[]).indexOf(slug);
  return i < 0 ? 999 : i;
};

/**
 * ARD 07 (task 11): the workspace style library. Rows with `spec IS NOT NULL AND status <>
 * 'inactive'` are workspace styles; the twelve new rows stay `draft`, so Ideas, taxonomy and
 * interests (which read `status = 'active'`) do not list them. The list follows the library order
 * of `STYLE_SPECS` (the three older rows keep their own `sort_order`; register note 24 Nov 2026).
 */
@Injectable()
export class WorkspaceStylesService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async list(): Promise<WorkspaceStyleList> {
    const rows = await this.db.sql<
      { id: string; slug: string; spec: unknown; sort_order: number }[]
    >`
      SELECT id, slug::text AS slug, spec, sort_order FROM styles
       WHERE spec IS NOT NULL AND status <> 'inactive'`;
    const items = rows
      .map((r) => {
        const spec = StyleSpec.safeParse(typeof r.spec === 'string' ? JSON.parse(r.spec) : r.spec);
        return spec.success ? { id: r.id, spec: spec.data, sort: r.sort_order } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => order(a.spec.slug) - order(b.spec.slug) || a.sort - b.sort)
      .map(({ id, spec }) => ({
        id,
        slug: spec.slug,
        display_name: spec.display_name,
        summary: spec.summary,
        swatch: spec.swatch,
        swatch_label: swatchLabel(spec.swatch),
        materials: spec.materials.slice(0, 3),
        best_room_types: spec.best_room_types,
      }));
    return { items, auto: { ...AUTO_STYLE_CARD } };
  }

  /** A workspace style (spec, not inactive) or an older active style; null when neither. */
  async resolve(styleId: string): Promise<ResolvedStyle | null> {
    const [row] = await this.db.sql<{ id: string; name: string; slug: string; spec: unknown }[]>`
      SELECT id, name, slug::text AS slug, spec FROM styles
       WHERE id = ${styleId}
         AND ((spec IS NOT NULL AND status <> 'inactive') OR status = 'active')`;
    if (!row) return null;
    const spec = StyleSpec.safeParse(
      typeof row.spec === 'string' ? JSON.parse(row.spec) : row.spec,
    );
    return spec.success
      ? { id: row.id, name: spec.data.display_name, slug: spec.data.slug }
      : { id: row.id, name: row.name, slug: null };
  }
}
