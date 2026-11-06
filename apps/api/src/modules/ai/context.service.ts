import { Inject, Injectable } from '@nestjs/common';
import type { BoardContext } from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { libraryAiRefusals } from './library-guard';
import { pgArray } from './sql-values';

/** At most this many image references reach `editImage` from a board (prompt 09 T15). */
export const MAX_CONTEXT_IMAGES = 4;

export interface SerialiseOptions {
  /** Set only when the member ticked notes in the AI screen; note text is never sent otherwise. */
  includeNotes?: boolean;
}

interface ItemRow {
  id: string;
  kind: BoardContext['items'][number]['kind'];
  file_id: string | null;
  note_text: string | null;
}

/**
 * The board context serialiser (AM-091, CP-6, MB-8 T15). A run sees only the board items the member
 * selected: confirmed tag slugs with counts (sources professional, staff, confirmed; never
 * `model_suggested`), the merged dominant colours of the selected images, and the item kinds with
 * file references. Note text appears only when `includeNotes` is set. Another member's board is 404.
 */
@Injectable()
export class AiContextService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async serialiseBoardContext(
    boardId: string,
    itemIds: string[],
    userId: string,
    opts: SerialiseOptions = {},
  ): Promise<BoardContext> {
    const owned = await this.db.sql<{ id: string }[]>`
      SELECT id FROM boards WHERE id = ${boardId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
    if (!owned[0]) throw new ApiError('NOT_FOUND');
    if (itemIds.length === 0) return { board_id: boardId, tags: [], colours: [], items: [] };

    const rows = await this.db.sql<ItemRow[]>`
      SELECT bi.id, bi.kind::text AS kind,
             coalesce(bi.file_id, pi.file_id, sd.file_id) AS file_id, bi.note_text
        FROM board_items bi
        LEFT JOIN portfolio_images pi ON pi.id = bi.portfolio_image_id
        LEFT JOIN studio_designs sd ON sd.id = bi.studio_design_id
       WHERE bi.board_id = ${boardId} AND bi.id = ANY (${pgArray(itemIds)}::uuid[])
       ORDER BY bi.sort_order, bi.id`;
    if (rows.length !== new Set(itemIds).size) throw new ApiError('NOT_FOUND');
    // TC-15 (D-EV-06): a library design reaches the run only while its licence allows AI features;
    // otherwise its kind stays and its file, tags and colours are left out.
    const refused = await libraryAiRefusals(
      this.db,
      rows.map((r) => r.file_id).filter((f): f is string => f !== null),
      'features',
    );
    const items = rows.map((r) =>
      r.file_id && refused.has(r.file_id) ? { ...r, file_id: null } : r,
    );

    let imagesLeft = MAX_CONTEXT_IMAGES;
    const out: BoardContext['items'] = items.map((i) => {
      const hasImage = Boolean(i.file_id) && i.kind !== 'note' && i.kind !== 'colour_swatch';
      const fileId = hasImage && imagesLeft > 0 ? i.file_id : null;
      if (fileId) imagesLeft -= 1;
      return {
        kind: i.kind,
        file_id: fileId,
        ...(opts.includeNotes && i.kind === 'note' && i.note_text
          ? { note_text: i.note_text }
          : {}),
      };
    });

    const fileIds = items.filter((i) => i.file_id && i.kind !== 'note').map((i) => i.file_id!);
    const tags = fileIds.length
      ? await this.db.sql<{ slug: string; count: number }[]>`
          SELECT t.slug::text AS slug, count(DISTINCT ft.file_id)::int AS count
            FROM file_tags ft JOIN tags t ON t.id = ft.tag_id
           WHERE ft.file_id = ANY (${pgArray(fileIds)}::uuid[])
             AND ft.source IN ('professional', 'staff', 'confirmed')
             AND t.status = 'active'
           GROUP BY t.slug ORDER BY count DESC, t.slug`
      : [];
    const features = fileIds.length
      ? await this.db.sql<{ dominant_colours: { hex: string; weight: number }[] }[]>`
          SELECT dominant_colours FROM file_features WHERE file_id = ANY (${pgArray(fileIds)}::uuid[])`
      : [];
    return {
      board_id: boardId,
      tags: tags.map((t) => ({ slug: t.slug, count: Number(t.count) })),
      colours: mergeColours(features.flatMap((f) => f.dominant_colours ?? [])),
      items: out,
    };
  }
}

/** Merges per-image colours by exact hex, sums weights, keeps the 8 heaviest, normalised to 1. */
export function mergeColours(colours: { hex: string; weight: number }[]): BoardContext['colours'] {
  const sum = new Map<string, number>();
  for (const c of colours) {
    const hex = c.hex.toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) continue;
    sum.set(hex, (sum.get(hex) ?? 0) + (Number.isFinite(c.weight) ? c.weight : 0));
  }
  const top = [...sum.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8);
  const total = top.reduce((s, [, w]) => s + w, 0) || 1;
  return top.map(([hex, w]) => ({ hex, weight: Math.round((w / total) * 1000) / 1000 }));
}
