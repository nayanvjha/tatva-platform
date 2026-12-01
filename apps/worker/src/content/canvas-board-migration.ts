import { randomUUID } from 'node:crypto';
import { PAGE, scene } from '@tatva/core';
import type { Sql } from 'postgres';

/**
 * J-56 A4 board migration (G-13 task 8, options note section 1 (d)). While `features.canvas_web` is on,
 * each board with a `board_canvases` document and no canvas yet gets one `board_a4` document holding
 * one frame of its page size; items become images (or products), labels become text. The board rows are
 * only read: the phone keeps editing the old board until G-17. Idempotent (`source_board_id` is unique);
 * a placement whose item has gone is skipped and listed in the job's result, the board untouched.
 * Locally it runs with the switch; on staging only when the founder asks (the switch decides).
 */
export const CANVAS_BOARD_MIGRATION_JOB = 'canvas-board-migration';
const BATCH = 100;

interface BoardRow {
  board_id: string;
  owner_user_id: string;
  name: string;
  orientation: 'landscape' | 'portrait';
  placements: unknown;
  project_id: string | null;
}

export interface BoardMigrationResult {
  skipped_off: boolean;
  documents: number;
  elements: number;
  skipped_placements: { board_id: string; placement_ids: string[] }[];
}

export async function runCanvasBoardMigration(sql: Sql): Promise<BoardMigrationResult> {
  const out: BoardMigrationResult = {
    skipped_off: false,
    documents: 0,
    elements: 0,
    skipped_placements: [],
  };
  const [flag] = await sql<{ on: boolean | null }[]>`
    SELECT (value ->> 'enabled')::boolean AS on FROM settings WHERE key = 'features.canvas_web'`;
  if (flag?.on !== true) return { ...out, skipped_off: true };
  const boards = await sql<BoardRow[]>`
    SELECT b.id AS board_id, b.owner_user_id, b.name, c.orientation, c.placements,
           (SELECT a.project_id FROM project_assets a JOIN home_projects hp ON hp.id = a.project_id AND hp.deleted_at IS NULL
             WHERE a.board_id = b.id AND a.deleted_at IS NULL AND hp.owner_user_id = b.owner_user_id
             ORDER BY a.created_at LIMIT 1) AS project_id
      FROM boards b JOIN board_canvases c ON c.board_id = b.id
      JOIN users u ON u.id = b.owner_user_id AND u.deleted_at IS NULL
     WHERE b.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM canvas_documents d WHERE d.source_board_id = b.id)
     ORDER BY b.created_at
     LIMIT ${BATCH}`;
  for (const b of boards) {
    const placements = (
      typeof b.placements === 'string' ? JSON.parse(b.placements) : b.placements
    ) as scene.BoardPlacementLike[];
    const itemIds = placements.filter((p) => p.kind === 'item' && p.item_id).map((p) => p.item_id!);
    const items = await sql<
      { id: string; kind: string; file_id: string | null; product_id: string | null }[]
    >`
      SELECT i.id, i.kind::text AS kind, i.product_id,
             coalesce(i.file_id, pi.file_id, o.file_id, sd.file_id) AS file_id
        FROM board_items i
        LEFT JOIN portfolio_images pi ON pi.id = i.portfolio_image_id
        LEFT JOIN studio_designs sd ON sd.id = i.studio_design_id
        LEFT JOIN ai_run_outputs o ON o.id = i.ai_run_output_id
       WHERE i.board_id = ${b.board_id} AND i.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(itemIds)}::jsonb)::uuid)`;
    const map = new Map(
      items.map((i) => [
        i.id,
        {
          kind: i.kind === 'product' ? ('product' as const) : ('image' as const),
          file_id: i.file_id,
          product_id: i.product_id,
        },
      ]),
    );
    const { elements, skipped } = scene.boardToElements(
      PAGE[b.orientation],
      placements,
      map,
      randomUUID,
    );
    await sql.begin(async (tx) => {
      const [d] = await tx<{ id: string }[]>`
        INSERT INTO canvas_documents (project_id, owner_user_id, title, kind, source_board_id)
        VALUES (${b.project_id}, ${b.owner_user_id}, ${b.name.slice(0, 120)}, 'board_a4', ${b.board_id})
        ON CONFLICT (source_board_id) WHERE source_board_id IS NOT NULL DO NOTHING
        RETURNING id`;
      if (!d) return;
      // Scenario 2 W2.01: the canvas is listed in its board's project, with where it came from.
      if (b.project_id)
        await tx`
          INSERT INTO project_assets (project_id, kind, canvas_document_id, title, source_kind, provenance, added_by)
          SELECT ${b.project_id}, 'canvas_document', ${d.id}, ${b.name.slice(0, 120)}, 'canvas',
                 '{"origin":"board","linked_by":"backfill"}'::jsonb, ${b.owner_user_id}
           WHERE NOT EXISTS (SELECT 1 FROM project_assets a
                              WHERE a.project_id = ${b.project_id} AND a.canvas_document_id = ${d.id}
                                AND a.deleted_at IS NULL)`;
      for (const e of elements) {
        const fileId = typeof e.props.file_id === 'string' ? e.props.file_id : null;
        await tx`
          INSERT INTO canvas_elements (id, document_id, parent_id, type, z, x, y, w, h, rotation, props, file_id, field_versions, created_by)
          VALUES (${e.id}, ${d.id}, ${e.parent_id}, ${e.type}, ${e.z}, ${e.x}, ${e.y}, ${e.w}, ${e.h}, ${e.rotation},
                  ${JSON.stringify(e.props)}::jsonb, ${fileId}, '{}'::jsonb, ${b.owner_user_id})`;
      }
      out.documents += 1;
      out.elements += elements.length;
      if (skipped.length)
        out.skipped_placements.push({ board_id: b.board_id, placement_ids: skipped });
    });
  }
  return out;
}
