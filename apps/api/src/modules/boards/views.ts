import type {
  BoardAiPictures,
  BoardCard,
  BoardExtras,
  BoardLikedAspect,
  BoardLikes,
  BoardItem,
  BoardProducts,
  CatalogueCard,
  LibraryDesign,
  BoardSnapshot,
  PublicImage,
  RoomType,
  Swatch,
} from '@tatva/contracts';
import { blockedBetweenSql, imagePublicSql, type schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql, type SQL } from 'drizzle-orm';
import { isoSql } from '../discovery/cards';
import { publicImage, type PublicFile } from '../discovery/images';
import type { Runner } from '../conversations/conversation-views';
import { buildPalette, hexToLab, type ColourFamily, type WeightedColour } from './palette';

const iso = (column: string) => sql.raw(isoSql(column));

/** One board row as the views read it. */
export interface BoardRow {
  id: string;
  owner_user_id: string;
  name: string;
  room_type: RoomType | null;
  cover_item_id: string | null;
  made_with_ai: boolean;
  last_edited_at: string;
  shared: boolean;
  item_count: number;
}

export const BOARD_COLUMNS = sql`
  b.id, b.owner_user_id, b.name, b.room_type, b.cover_item_id, b.made_with_ai,
  ${iso('b.last_edited_at')} AS last_edited_at,
  EXISTS (SELECT 1 FROM board_shares s WHERE s.board_id = b.id AND s.revoked_at IS NULL) AS shared,
  (SELECT count(*)::int FROM board_items ic WHERE ic.board_id = b.id) AS item_count,
  to_char(b.last_edited_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at`;

/** One item row with its source resolved for `viewer` (a block either way hides the source). */
export interface ItemRow {
  id: string;
  board_id: string;
  kind: BoardItem['kind'];
  sort_order: number;
  portfolio_image_id: string | null;
  note_text: string | null;
  swatch: Swatch | null;
  snapshot: Partial<BoardSnapshot>;
  created_at: string;
  available: boolean;
  project_id: string | null;
  pro_id: string | null;
  pro_slug: string | null;
  pro_name: string | null;
  pro_is_sample: boolean | null;
  project_title: string | null;
  file: PublicFile | null;
  colours: WeightedColour[] | null;
  /** TC-15 (D-EV-02): a library item whose design passes `library_designs_eligible`. */
  library_ok: boolean | null;
  /** T2-3b: an `ai_design` item whose concept picture is still there (`aiPictureLiveSql`). */
  ai_ok?: boolean | null;
}

/**
 * T2-3b: an `ai_design` item's concept picture is live while its run is not deleted, its file is
 * not deleted, moderation has not held it (D-ARD-20: flagged or removed is hidden from the owner
 * too) and the file belongs to the board's owner. Never depends on who is reading.
 */
export function aiPictureLiveSql(item = 'i'): SQL {
  return sql.raw(`EXISTS (
    SELECT 1 FROM ai_run_outputs ao
      JOIN ai_runs ar ON ar.id = ao.run_id AND ar.deleted_at IS NULL
      JOIN files af ON af.id = ao.file_id AND af.deleted_at IS NULL
                   AND af.moderation_status::text NOT IN ('flagged', 'removed')
      JOIN boards ab ON ab.id = ${item}.board_id AND ab.owner_user_id = af.owner_user_id
     WHERE ao.id = ${item}.ai_run_output_id)`);
}

/**
 * The item columns, with an idea's source resolved by the P8 public image rule plus the P10
 * block rule between the viewer and the professional; an unavailable source returns no file.
 */
export function itemColumns(): SQL {
  const rule = sql.raw(`(${imagePublicSql('pi', 'f', 'pp', 'pr', 'u')}
    AND NOT ${blockedBetweenSql('u.id', 'v.viewer_id')})`);
  return sql`
    i.id, i.board_id, i.kind, i.sort_order, i.portfolio_image_id, i.note_text, i.swatch, i.snapshot,
    ${iso('i.created_at')} AS created_at,
    coalesce(i.kind = 'idea' AND pi.id IS NOT NULL AND ${rule}, false) AS available,
    pp.id AS project_id, pr.id AS pro_id, pr.slug AS pro_slug, pr.display_name AS pro_name,
    pr.is_sample AS pro_is_sample, pp.title AS project_title,
    CASE WHEN i.kind = 'idea' AND pi.id IS NOT NULL AND ${rule}
         THEN json_build_object('id', f.id, 'variants', f.variants, 'variants_meta', f.variants_meta)
    END AS file,
    CASE WHEN i.kind = 'idea' AND pi.id IS NOT NULL AND ${rule} THEN ff.dominant_colours END AS colours,
    (i.kind::text = 'library_design' AND EXISTS (
       SELECT 1 FROM library_designs_eligible le WHERE le.design_id = i.studio_design_id)) AS library_ok,
    (i.kind::text = 'ai_design' AND ${aiPictureLiveSql('i')}) AS ai_ok`;
}

export function itemJoins(viewer: string): SQL {
  return sql`
    FROM board_items i
    CROSS JOIN (SELECT ${viewer}::uuid AS viewer_id) v
    LEFT JOIN portfolio_images pi ON pi.id = i.portfolio_image_id
    LEFT JOIN files f ON f.id = pi.file_id
    LEFT JOIN portfolio_projects pp ON pp.id = pi.project_id
    LEFT JOIN professionals pr ON pr.id = pp.professional_id
    LEFT JOIN users u ON u.id = pr.user_id
    LEFT JOIN file_features ff ON ff.file_id = f.id`;
}

/**
 * Items of the given boards, in board order (sort_order, then created_at). Library designs and
 * (EC-019, D-EC-1902) catalogue products are left out: these lists feed `BoardDetail`, `SharedBoardDetail` and the canvas, which installed builds
 * parse strictly (D-FO-06); they are read through `readExtras` (TC-15, D-EV-02).
 */
export async function loadItems(
  runner: Runner,
  viewer: string,
  boardIds: readonly string[],
): Promise<ItemRow[]> {
  if (boardIds.length === 0) return [];
  const ids = sql.join(
    boardIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  return (await runner.execute(sql`
    SELECT ${itemColumns()} ${itemJoins(viewer)}
     WHERE i.board_id IN (${ids}) AND i.kind::text NOT IN ('library_design', 'product')
     ORDER BY i.board_id, i.sort_order, i.created_at, i.id`)) as unknown as ItemRow[];
}

export async function loadItem(
  runner: Runner,
  viewer: string,
  itemId: string,
): Promise<ItemRow | null> {
  const rows = (await runner.execute(sql`
    SELECT ${itemColumns()} ${itemJoins(viewer)} WHERE i.id = ${itemId}`)) as unknown as ItemRow[];
  return rows[0] ?? null;
}

const snapshotOf = (s: Partial<BoardSnapshot>): BoardSnapshot => ({
  title: s.title ?? null,
  professional_name: s.professional_name ?? null,
  placeholder_hash: s.placeholder_hash ?? null,
  w: s.w ?? null,
  h: s.h ?? null,
});

const imageAlt = (row: ItemRow) =>
  [row.project_title, row.pro_name ? `by ${row.pro_name}` : null].filter(Boolean).join(', ');

export async function toItem(
  row: ItemRow,
  storage: Storage,
  size: 'display' | 'thumb' = 'display',
): Promise<BoardItem> {
  let idea: BoardItem['idea'] = null;
  if (row.kind === 'idea' && row.available && row.file && row.portfolio_image_id) {
    const image = await publicImage(storage, row.file, size, imageAlt(row));
    if (image) {
      idea = {
        portfolio_image_id: row.portfolio_image_id,
        project_id: row.project_id!,
        professional: { id: row.pro_id!, slug: row.pro_slug!, display_name: row.pro_name! },
        image,
      };
    }
  }
  // T2-3b: an AI picture that was deleted reads `deleted_ai` (the enum's own word for it); the
  // picture itself is never in this shape (it is private), only its tile.
  const state: BoardItem['state'] =
    row.kind === 'ai_design'
      ? row.ai_ok === true
        ? 'ok'
        : 'deleted_ai'
      : (row.kind === 'idea' && !idea) || (row.kind === 'library_design' && row.library_ok !== true)
        ? 'unavailable'
        : 'ok';
  return {
    id: row.id,
    board_id: row.board_id,
    kind: row.kind,
    state,
    sort_order: row.sort_order,
    idea,
    note_text: row.kind === 'note' ? row.note_text : null,
    swatch: row.kind === 'colour_swatch' || row.kind === 'material_swatch' ? row.swatch : null,
    snapshot: snapshotOf(row.snapshot ?? {}),
    created_at: row.created_at,
    // First-open (D-FO-01): only an idea that still resolves carries its professional's label.
    is_sample: idea !== null && row.pro_is_sample === true,
  };
}

/** The colour families of the active vocabulary, for palette names (MB-2 seed 007). */
export async function colourFamilies(runner: Runner): Promise<ColourFamily[]> {
  const rows = (await runner.execute(sql`
    SELECT name, meta FROM tags
     WHERE kind = 'colour_family' AND status = 'active' AND retired_in IS NULL
     ORDER BY sort_order, name`)) as unknown as {
    name: string;
    meta: { lab_centroid?: number[]; hex_examples?: string[] };
  }[];
  return rows.flatMap((r) => {
    const c = r.meta.lab_centroid;
    if (Array.isArray(c) && c.length === 3) {
      return [{ name: r.name, lab: [c[0]!, c[1]!, c[2]!] as [number, number, number] }];
    }
    const hex = r.meta.hex_examples?.[0];
    return hex ? [{ name: r.name, lab: hexToLab(hex) }] : [];
  });
}

export function paletteOf(
  rows: readonly ItemRow[],
  families: readonly ColourFamily[],
  max: number,
  mergeDistance: number,
): Swatch[] {
  return buildPalette({
    swatches: rows.filter((r) => r.kind === 'colour_swatch' && r.swatch).map((r) => r.swatch!),
    imageColours: rows.filter((r) => r.available && r.colours).map((r) => r.colours!),
    families,
    max,
    mergeDistance,
  });
}

/**
 * The card a board shows in B-01 (resolution R3): the chosen cover when it is an available idea,
 * else the first available idea image, else up to four swatches, else empty. `thumbs` are up to
 * four idea thumbnails for the mosaic fallback.
 */
export async function toCard(
  board: BoardRow,
  items: readonly ItemRow[],
  storage: Storage,
): Promise<BoardCard> {
  const ideas = items.filter((i) => i.kind === 'idea' && i.available && i.file);
  const chosen = board.cover_item_id ? ideas.find((i) => i.id === board.cover_item_id) : undefined;
  const coverRow = chosen ?? ideas[0];
  let cover: PublicImage | null = null;
  if (coverRow?.file)
    cover = await publicImage(storage, coverRow.file, 'display', imageAlt(coverRow));
  const swatches = items
    .filter((i) => i.kind === 'colour_swatch' && i.swatch)
    .map((i) => i.swatch!);
  const thumbs: PublicImage[] = [];
  for (const i of ideas.slice(0, 4)) {
    const t = await publicImage(storage, i.file!, 'thumb', imageAlt(i));
    if (t) thumbs.push(t);
  }
  return {
    id: board.id,
    name: board.name,
    room_type: board.room_type,
    cover,
    cover_kind: cover
      ? chosen
        ? 'chosen'
        : 'first_image'
      : swatches.length
        ? 'swatches'
        : 'empty',
    cover_swatches: cover ? [] : swatches.slice(0, 4),
    thumbs,
    item_count: Number(board.item_count),
    tag: board.shared ? 'shared' : board.made_with_ai ? 'made_with_ai' : null,
    last_edited_at: board.last_edited_at,
  };
}

/** The display size of a stored derivative, for the snapshot's w and h. */
export function displaySize(meta: schema.FileVariantsMeta | null | undefined) {
  const m = meta?.crop_display ?? meta?.display ?? null;
  return { w: m?.w ?? null, h: m?.h ?? null };
}

/** The description of one board, read apart from `BOARD_COLUMNS` so the frozen shapes stay as they are. */
export async function readDetails(
  runner: Runner,
  boardId: string,
): Promise<{ board_id: string; description: string | null }> {
  const [row] = (await runner.execute(sql`
    SELECT description FROM boards WHERE id = ${boardId}`)) as unknown as {
    description: string | null;
  }[];
  return { board_id: boardId, description: row?.description ?? null };
}

/**
 * TC-15 (D-EV-02, D-EV-04): the board's library designs in board order, each resolved through the
 * library reader (the `library_designs_eligible` rule, D-TC-47), and every item note. A design that
 * is not eligible any more is `unavailable` with its snapshot; nothing says why.
 */
/** `GET /boards/{id}/likes` (design parity P1.3): items with at least one liked aspect. */
export async function readLikes(runner: Runner, boardId: string): Promise<BoardLikes> {
  const rows = (await runner.execute(sql`
    SELECT id AS item_id, liked_aspects AS aspects FROM board_items
     WHERE board_id = ${boardId} AND cardinality(liked_aspects) > 0
     ORDER BY sort_order, created_at, id`)) as unknown as {
    item_id: string;
    aspects: BoardLikedAspect[];
  }[];
  return {
    board_id: boardId,
    likes: rows.map((r) => ({ item_id: r.item_id, aspects: r.aspects })),
  };
}

export async function readExtras(
  runner: Runner,
  boardId: string,
  designs: (ids: readonly string[]) => Promise<Map<string, LibraryDesign>>,
): Promise<BoardExtras> {
  const rows = (await runner.execute(sql`
    SELECT id, board_id, sort_order, studio_design_id, snapshot, ${iso('created_at')} AS created_at
      FROM board_items
     WHERE board_id = ${boardId} AND kind::text = 'library_design'
     ORDER BY sort_order, created_at, id`)) as unknown as {
    id: string;
    board_id: string;
    sort_order: number;
    studio_design_id: string | null;
    snapshot: Partial<BoardSnapshot>;
    created_at: string;
  }[];
  const found = await designs(
    rows.map((r) => r.studio_design_id).filter((v): v is string => v !== null),
  );
  const notes = (await runner.execute(sql`
    SELECT id AS item_id, item_note AS note FROM board_items
     WHERE board_id = ${boardId} AND item_note IS NOT NULL
     ORDER BY sort_order, created_at, id`)) as unknown as { item_id: string; note: string }[];
  return {
    board_id: boardId,
    library_items: rows.map((r) => {
      const design = r.studio_design_id ? (found.get(r.studio_design_id) ?? null) : null;
      return {
        id: r.id,
        board_id: r.board_id,
        kind: 'library_design' as const,
        state: design ? ('ok' as const) : ('unavailable' as const),
        sort_order: r.sort_order,
        design,
        snapshot: snapshotOf(r.snapshot ?? {}),
        created_at: r.created_at,
      };
    }),
    notes: notes.map((n) => ({ item_id: n.item_id, note: n.note })),
  };
}

/**
 * EC-019 (D-EC-1902): the board's catalogue products in board order, each resolved through the
 * member catalogue rule (`listedCards`). A product that is not listed any more is `unavailable`
 * with its snapshot; nothing says why. Never a price (D-EC-0601).
 */
export async function readProducts(
  runner: Runner,
  boardId: string,
  cards: (ids: readonly string[]) => Promise<CatalogueCard[]>,
): Promise<BoardProducts> {
  const rows = (await runner.execute(sql`
    SELECT id, board_id, sort_order, product_id, snapshot, ${iso('created_at')} AS created_at
      FROM board_items
     WHERE board_id = ${boardId} AND kind::text = 'product' AND product_id IS NOT NULL
     ORDER BY sort_order, created_at, id`)) as unknown as {
    id: string;
    board_id: string;
    sort_order: number;
    product_id: string;
    snapshot: Partial<BoardSnapshot>;
    created_at: string;
  }[];
  const found = new Map((await cards(rows.map((r) => r.product_id))).map((c) => [c.id, c]));
  return {
    board_id: boardId,
    product_items: rows.map((r) => {
      const product = found.get(r.product_id) ?? null;
      return {
        id: r.id,
        board_id: r.board_id,
        kind: 'product' as const,
        state: product ? ('ok' as const) : ('unavailable' as const),
        sort_order: r.sort_order,
        product_id: r.product_id,
        product,
        snapshot: snapshotOf(r.snapshot ?? {}),
        created_at: r.created_at,
      };
    }),
  };
}

/**
 * T2-3b: the board's AI pictures in board order, for the owner only (the caller checks). The file
 * id goes to the owner's own `GET /files/{id}/link`; a deleted design reads `deleted`, no file.
 */
export async function readAiPictures(runner: Runner, boardId: string): Promise<BoardAiPictures> {
  const rows = (await runner.execute(sql`
    SELECT i.id AS item_id, ${aiPictureLiveSql('i')} AS live, o.file_id,
           coalesce((f.variants_meta->'display'->>'w')::int, f.width, (i.snapshot->>'w')::int) AS width,
           coalesce((f.variants_meta->'display'->>'h')::int, f.height, (i.snapshot->>'h')::int) AS height
      FROM board_items i
      LEFT JOIN ai_run_outputs o ON o.id = i.ai_run_output_id
      LEFT JOIN files f ON f.id = o.file_id
     WHERE i.board_id = ${boardId} AND i.kind::text = 'ai_design'
     ORDER BY i.sort_order, i.created_at, i.id`)) as unknown as {
    item_id: string;
    live: boolean;
    file_id: string | null;
    width: number | null;
    height: number | null;
  }[];
  const side = (v: number | null) => (v !== null && Number(v) >= 1 ? Math.round(Number(v)) : null);
  return {
    board_id: boardId,
    pictures: rows.map((r) => ({
      item_id: r.item_id,
      state: r.live ? ('ok' as const) : ('deleted' as const),
      file_id: r.live ? r.file_id : null,
      width: side(r.width),
      height: side(r.height),
    })),
  };
}
