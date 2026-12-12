import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AddBoardItem,
  AddBoardItemResult,
  BoardAiPictures,
  BoardCard,
  BoardDetail,
  BoardDetails,
  BoardExtras,
  BoardItem,
  BoardItemKind,
  BoardLikedAspect,
  BoardLikes,
  BoardLimits,
  BoardList,
  BoardProducts,
  BoardsQuery,
  CreateBoard,
  RoomType,
  SaveSuggestion,
  SavedIn,
  UpdateBoard,
  UpdateBoardItem,
} from '@tatva/contracts';
import { BOARD_LIKED_ASPECTS } from '@tatva/contracts';
import { screenText, validateBoardName, type NoteSection } from '@tatva/core';
import { blockedBetweenSql, imagePublicSql, type schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { Tx } from '../../common/database/transaction';
import { escapeLike } from '../../common/database/like';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { STORAGE } from '../../infra/infra.module';
import { CatalogueBrowseService } from '../catalogue/catalogue-browse.service';
import { LibraryReader } from '../library/library-reader';
import type { Runner } from '../conversations/conversation-views';
import { BoardAccess } from './board-access';
import { composed } from './canvas.service';
import {
  BOARD_COLUMNS,
  colourFamilies,
  displaySize,
  loadItem,
  loadItems,
  paletteOf,
  toCard,
  toItem,
  type BoardRow,
  type ItemRow,
  readAiPictures,
  readDetails,
  readExtras,
  readLikes,
  readProducts,
} from './views';

const PAGE = 20;
const WRITABLE = new Set(['idea', 'note', 'colour_swatch', 'library_design', 'product']);

interface ImageSource {
  portfolio_image_id: string;
  project_title: string;
  room_type: RoomType | null;
  pro_name: string;
  placeholder_hash: string | null;
  variants_meta: schema.FileVariantsMeta | null;
}

/**
 * MB-3 boards and items (Batch A19 MVP subset; prompt 04 sections 8.4 and 11 T06 to T08). Every
 * query carries the owner predicate; an item route always takes the board id.
 */
@Injectable()
export class BoardsService {
  private readonly cursorKey: Buffer;

  constructor(
    private readonly access: BoardAccess,
    private readonly idempotency: IdempotencyService,
    private readonly events: ServerEventsService,
    private readonly library: LibraryReader,
    private readonly catalogue: CatalogueBrowseService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(ENV) env: Env,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  private get db() {
    return this.access.db.db;
  }

  // ---------------------------------------------------------------------------------------------
  // Reads

  async list(actor: UserActor, query: BoardsQuery): Promise<BoardList> {
    await this.access.assertOn();
    const me = actor.userId;
    const limit = query.limit ?? PAGE;
    const hash = inputHash({ boards: me, q: query.q ?? null });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;
    const before = after
      ? sql`AND (b.last_edited_at, b.id) < (${after.k[0] as string}::timestamptz, ${after.id}::uuid)`
      : sql``;
    // Universal search (dp-search): a name substring only; boards are a small per-owner list,
    // so a plain escaped ILIKE needs no new index (no pg_trgm, no search_text column).
    const nameFilter = query.q ? sql`AND b.name ILIKE ${`%${escapeLike(query.q)}%`}` : sql``;
    const rows = (await this.db.execute(sql`
      SELECT ${BOARD_COLUMNS} FROM boards b
       WHERE b.owner_user_id = ${me} AND b.deleted_at IS NULL ${nameFilter} ${before}
       ORDER BY b.last_edited_at DESC, b.id DESC
       LIMIT ${limit + 1}`)) as unknown as (BoardRow & { sort_at: string })[];
    const page = rows.slice(0, limit);
    const items = await loadItems(
      this.db,
      me,
      page.map((b) => b.id),
    );
    const data = [];
    for (const b of page) {
      data.push(
        await toCard(
          b,
          items.filter((i) => i.board_id === b.id),
          this.storage,
        ),
      );
    }
    const last = page.at(-1);
    return {
      data,
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(this.cursorKey, { k: [last.sort_at], id: last.id }, hash)
          : null,
    };
  }

  /**
   * H-11 (A1, `GET /home/continue`): the caller's boards with at least one item, most recently
   * edited first (D-A1-04). The caller checks `features.boards`; an empty board is not something to
   * pick up.
   */
  async recentWithItems(me: string, limit: number): Promise<BoardCard[]> {
    const rows = (await this.db.execute(sql`
      SELECT ${BOARD_COLUMNS} FROM boards b
       WHERE b.owner_user_id = ${me} AND b.deleted_at IS NULL
         AND EXISTS (SELECT 1 FROM board_items i WHERE i.board_id = b.id)
       ORDER BY b.last_edited_at DESC, b.id DESC
       LIMIT ${limit}`)) as unknown as BoardRow[];
    const items = await loadItems(
      this.db,
      me,
      rows.map((b) => b.id),
    );
    const cards: BoardCard[] = [];
    for (const b of rows) {
      cards.push(
        await toCard(
          b,
          items.filter((i) => i.board_id === b.id),
          this.storage,
        ),
      );
    }
    return cards;
  }

  async detail(runner: Runner, me: string, board: BoardRow): Promise<BoardDetail> {
    const limits = await this.access.limits();
    const items = await loadItems(runner, me, [board.id]);
    const families = await colourFamilies(runner);
    const [shares] = (await runner.execute(sql`
      SELECT count(*)::int AS n FROM board_shares
       WHERE board_id = ${board.id} AND kind = 'conversation' AND revoked_at IS NULL`)) as unknown as {
      n: number;
    }[];
    const resolved: BoardItem[] = [];
    for (const i of items) resolved.push(await toItem(i, this.storage));
    return {
      ...(await toCard(board, items, this.storage)),
      items: resolved,
      palette: paletteOf(items, families, limits.palette_colours, limits.palette_merge_distance),
      shares: { conversation_count: Number(shares?.n ?? 0), link_active: false },
    };
  }

  async get(actor: UserActor, id: string): Promise<BoardDetail> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, id);
    return this.detail(this.db, actor.userId, board);
  }

  /** C-04 one tap (D-MB3-04): same-room board, else the last edited, else none. */
  async suggestion(actor: UserActor, roomType: RoomType | undefined): Promise<SaveSuggestion> {
    await this.access.assertOn();
    const me = actor.userId;
    if (roomType) {
      const [same] = (await this.db.execute(sql`
        SELECT id FROM boards
         WHERE owner_user_id = ${me} AND deleted_at IS NULL AND room_type = ${roomType}::room_type
         ORDER BY last_edited_at DESC, id DESC LIMIT 1`)) as unknown as { id: string }[];
      if (same) return { board_id: same.id, reason: 'same_room' };
    }
    const [last] = (await this.db.execute(sql`
      SELECT id FROM boards WHERE owner_user_id = ${me} AND deleted_at IS NULL
       ORDER BY last_edited_at DESC, id DESC LIMIT 1`)) as unknown as { id: string }[];
    return last ? { board_id: last.id, reason: 'last_used' } : { board_id: null, reason: 'none' };
  }

  async savedIn(
    actor: UserActor,
    source: { portfolio_image_id?: string; library_design_id?: string; product_id?: string },
  ): Promise<SavedIn> {
    await this.access.assertOn();
    // TC-15 (D-EV-02): a library design by its design id, under the same rule as a photo.
    // EC-019 (D-EC-1902): a catalogue product by its product id.
    const match = source.product_id
      ? sql`i.product_id = ${source.product_id}`
      : source.library_design_id
        ? sql`i.studio_design_id = ${source.library_design_id}`
        : sql`i.portfolio_image_id = ${source.portfolio_image_id!}`;
    const rows = (await this.db.execute(sql`
      SELECT b.id FROM boards b JOIN board_items i ON i.board_id = b.id
       WHERE b.owner_user_id = ${actor.userId} AND b.deleted_at IS NULL AND ${match}
       ORDER BY b.last_edited_at DESC, b.id DESC`)) as unknown as { id: string }[];
    return { board_ids: rows.map((r) => r.id) };
  }

  /**
   * B-01 and C-04 (A3, D-A3-01): the caller's live board count and the limits from
   * `limits.boards`, so a screen shows "full" before the server refuses. Own count only.
   */
  async limitsFor(actor: UserActor): Promise<BoardLimits> {
    await this.access.assertOn();
    const limits = await this.access.limits();
    const [row] = (await this.db.execute(sql`
      SELECT count(*)::int AS n FROM boards
       WHERE owner_user_id = ${actor.userId} AND deleted_at IS NULL`)) as unknown as {
      n: number;
    }[];
    return {
      boards: { used: Number(row?.n ?? 0), limit: limits.boards_per_user },
      items_per_board: limits.items_per_board,
      notes_per_board: limits.notes_per_board,
      note_length: limits.note_length,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Boards

  async create(
    actor: UserActor,
    body: CreateBoard,
    key: string | undefined,
  ): Promise<{ status: number; body: BoardDetail; replayed: boolean }> {
    await this.access.assertOn();
    const me = actor.userId;
    const limits = await this.access.limits();
    const name = this.checkedName(body.name);
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /boards', key, body },
        async () => {
          // One member's creates are serialised by the lock on their user row.
          await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
          const [count] = (await tx.execute(sql`
            SELECT count(*)::int AS n FROM boards
             WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
          if (Number(count?.n ?? 0) >= limits.boards_per_user) {
            throw new ApiError('BOARD_LIMIT_REACHED', { limit: limits.boards_per_user });
          }
          const [row] = (await tx.execute(sql`
            INSERT INTO boards (owner_user_id, name, room_type)
            VALUES (${me}, ${name}, ${body.room_type ?? null}::room_type)
            RETURNING id`)) as unknown as { id: string }[];
          await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_created', {
            board_id: row!.id,
            has_room: Boolean(body.room_type),
          });
          const board = await this.access.owned(tx, me, row!.id);
          return {
            status: 201,
            resourceType: 'board',
            resourceId: row!.id,
            body: await this.detail(tx, me, board),
          };
        },
        async (_type, id) => this.detail(tx, me, await this.access.owned(tx, me, id)),
      ),
    );
  }

  /**
   * TB-3 (D-TB-28, seam with Track B): a saved AI moodboard becomes one new private board marked
   * `made_with_ai`, under the same `boards_per_user` limit and the same idempotency as `POST /boards`.
   * Colours are `colour_swatch` items; materials, furniture direction and the one line are notes (MB-9:
   * "material and furniture direction as notes until material_swatch exists"). The AI module calls this;
   * it never writes boards itself.
   */
  async createFromAiMoodboard(
    actor: UserActor,
    input: {
      name: string;
      room_type: RoomType | null;
      colours: { hex: string; name: string }[];
      /** T2-2: each note may carry its moodboard section, kept in the item snapshot. */
      notes: (string | { text: string; section: NoteSection })[];
      source_run_id: string;
      /**
       * T2-3b: the concept's Tatva AI picture (a workspace output of the caller's), saved first as the
       * board's `ai_design` item and placed as the hero of the page. Width and height go in the
       * snapshot for the box proportions; never a placeholder hash (the picture is private).
       */
      picture?: { output_id: string; width: number | null; height: number | null } | null;
    },
    key: string | undefined,
  ): Promise<{ status: number; body: { board_id: string }; replayed: boolean }> {
    await this.access.assertOn();
    const me = actor.userId;
    const limits = await this.access.limits();
    const name = this.checkedName(input.name);
    if (input.colours.length > limits.palette_colours) {
      throw new ApiError('BOARD_ITEM_LIMIT_REACHED', { limit: limits.palette_colours });
    }
    const pictures = input.picture ? 1 : 0;
    if (input.colours.length + input.notes.length + pictures > limits.items_per_board) {
      throw new ApiError('BOARD_ITEM_LIMIT_REACHED', { limit: limits.items_per_board });
    }
    const notes = input.notes.map((n) =>
      typeof n === 'string' ? { text: n, section: null } : { text: n.text, section: n.section },
    );
    for (const n of notes) await this.noteLength(n.text);
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        {
          userId: me,
          scope: 'POST /ai/moodboards/save-as-board',
          key,
          body: { run: input.source_run_id, name },
        },
        async () => {
          await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
          const [count] = (await tx.execute(sql`
            SELECT count(*)::int AS n FROM boards
             WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
          if (Number(count?.n ?? 0) >= limits.boards_per_user) {
            throw new ApiError('BOARD_LIMIT_REACHED', { limit: limits.boards_per_user });
          }
          const [row] = (await tx.execute(sql`
            INSERT INTO boards (owner_user_id, name, room_type, made_with_ai)
            VALUES (${me}, ${name}, ${input.room_type}::room_type, true)
            RETURNING id`)) as unknown as { id: string }[];
          const boardId = row!.id;
          let sort = 0;
          // T2-2: the items as inserted, for the composed page written below.
          const placed: Parameters<typeof composed>[1] = [];
          if (input.picture) {
            const w = input.picture.width && input.picture.width > 0 ? input.picture.width : null;
            const h =
              input.picture.height && input.picture.height > 0 ? input.picture.height : null;
            const snapshot = { title: 'Concept picture', made_with_ai: true, w, h };
            const [item] =
              (await tx.execute(sql`INSERT INTO board_items (board_id, kind, ai_run_output_id, snapshot, sort_order, added_by_user_id)
              VALUES (${boardId}, 'ai_design', ${input.picture.output_id}, ${JSON.stringify(snapshot)}::jsonb, ${sort++}, ${me})
              RETURNING id`)) as unknown as { id: string }[];
            placed.push({
              id: item!.id,
              kind: 'ai_design',
              swatch: null,
              note_text: null,
              snapshot,
            });
          }
          for (const c of input.colours) {
            const [item] =
              (await tx.execute(sql`INSERT INTO board_items (board_id, kind, swatch, snapshot, sort_order, added_by_user_id)
              VALUES (${boardId}, 'colour_swatch', ${JSON.stringify({ hex: c.hex, name: c.name })}::jsonb,
                      ${JSON.stringify({ made_with_ai: true })}::jsonb, ${sort++}, ${me})
              RETURNING id`)) as unknown as { id: string }[];
            placed.push({
              id: item!.id,
              kind: 'colour_swatch',
              swatch: { hex: c.hex, name: c.name },
              note_text: null,
              snapshot: {},
            });
          }
          for (const n of notes) {
            const snapshot = n.section
              ? { made_with_ai: true, section: n.section }
              : { made_with_ai: true };
            const [item] =
              (await tx.execute(sql`INSERT INTO board_items (board_id, kind, note_text, snapshot, sort_order, added_by_user_id)
              VALUES (${boardId}, 'note', ${n.text}, ${JSON.stringify(snapshot)}::jsonb, ${sort++}, ${me})
              RETURNING id`)) as unknown as { id: string }[];
            placed.push({
              id: item!.id,
              kind: 'note',
              swatch: null,
              note_text: n.text,
              snapshot: snapshot as ItemRow['snapshot'],
            });
          }
          // T2-2: the page is composed now and stored as version 1, so the canvas, Present, the
          // PDF export and copies all start from the same laid-out page, never a blank one.
          const doc = composed(name, placed);
          await tx.execute(sql`
            INSERT INTO board_canvases (board_id, version, orientation, background, placements, updated_by_user_id)
            VALUES (${boardId}, 1, ${doc.orientation}, ${doc.background},
                    ${JSON.stringify(doc.placements)}::jsonb, ${me})`);
          await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_created', {
            board_id: boardId,
            has_room: Boolean(input.room_type),
          });
          return {
            status: 201,
            resourceType: 'board',
            resourceId: boardId,
            body: { board_id: boardId },
          };
        },
        (_type, id) => Promise.resolve({ board_id: id }),
      ),
    );
  }

  async update(actor: UserActor, id: string, body: UpdateBoard): Promise<BoardDetail> {
    await this.access.assertOn();
    const me = actor.userId;
    const description = this.checkedDescription(body.description);
    return this.db.transaction(async (tx) => {
      await this.access.owned(tx, me, id, true);
      if (description !== undefined) {
        await tx.execute(sql`UPDATE boards SET description = ${description} WHERE id = ${id}`);
      }
      if (body.name !== undefined) {
        await tx.execute(
          sql`UPDATE boards SET name = ${this.checkedName(body.name)} WHERE id = ${id}`,
        );
      }
      if (body.room_type !== undefined) {
        await tx.execute(
          sql`UPDATE boards SET room_type = ${body.room_type}::room_type WHERE id = ${id}`,
        );
      }
      if (body.cover_item_id !== undefined) {
        if (body.cover_item_id !== null) {
          const [item] = (await tx.execute(sql`
            SELECT 1 FROM board_items WHERE id = ${body.cover_item_id} AND board_id = ${id}`)) as unknown[];
          if (!item) {
            throw new ApiError('VALIDATION_FAILED', {
              field: 'cover_item_id',
              rule: 'not_on_board',
            });
          }
        }
        await tx.execute(
          sql`UPDATE boards SET cover_item_id = ${body.cover_item_id} WHERE id = ${id}`,
        );
      }
      await this.access.touch(tx, id);
      return this.detail(tx, me, await this.access.owned(tx, me, id));
    });
  }

  /** Soft delete; every active share stops in the same transaction (prompt 04 section 8.4). */
  async remove(actor: UserActor, id: string): Promise<void> {
    await this.access.assertOn();
    await this.db.transaction(async (tx) => {
      await this.access.owned(tx, actor.userId, id, true);
      await tx.execute(sql`UPDATE boards SET deleted_at = now() WHERE id = ${id}`);
      await tx.execute(sql`
        UPDATE board_shares SET revoked_at = now() WHERE board_id = ${id} AND revoked_at IS NULL`);
    });
  }

  /**
   * TC-6a (D-TC-92): the board description, trimmed by the contract; empty clears it. A phone number
   * or a link holds it with 422 BLOCKED_TEXT, and neither the text nor the reason is echoed or logged.
   */
  private checkedDescription(value: string | null | undefined): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value.length === 0) return null;
    if (screenText(value) !== null) throw new ApiError('BLOCKED_TEXT');
    return value;
  }

  /** `GET /boards/{id}/extras` (B-02): library designs and item notes (TC-15, D-EV-02, D-EV-04). */
  async extras(actor: UserActor, id: string): Promise<BoardExtras> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, id);
    return readExtras(this.db, board.id, (ids) => this.library.designs(ids));
  }

  /** `GET /boards/{id}/likes` (C-04, design parity P1.3): what the owner likes about each item. */
  async likes(actor: UserActor, id: string): Promise<BoardLikes> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, id);
    return readLikes(this.db, board.id);
  }

  /** T2-3b: the caller's board's private AI pictures (file ids for the owner's picture link). */
  async aiPictures(actor: UserActor, id: string): Promise<BoardAiPictures> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, id);
    return readAiPictures(this.db, board.id);
  }

  /** EC-019 (D-EC-1902): the products on the caller's board, each resolved as listed or not. */
  async products(actor: UserActor, id: string): Promise<BoardProducts> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, id);
    return readProducts(this.db, board.id, (ids) => this.catalogue.listedCards(ids));
  }

  /**
   * TC-15 (D-EV-04): an item note, trimmed by the contract; empty or null clears it. A phone
   * number or a link is 422 BLOCKED_TEXT, the board description's rule (D-TC-92).
   */
  private checkedItemNote(value: string | null | undefined): string | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value.length === 0) return null;
    this.screen(value);
    return value;
  }

  /** `GET /boards/{id}/details` (B-02, B-03): the owner's board description (D-TC-92). */
  async details(actor: UserActor, id: string): Promise<BoardDetails> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, id);
    return readDetails(this.db, board.id);
  }

  /**
   * TC-15 (D-EV-05, closes C-BL-06): names, notes and labels take the board description's screen
   * (phones by the MSG-015 rule, then links); 422 BLOCKED_TEXT, never echoed or logged.
   */
  private screen(text: string): void {
    if (screenText(text) !== null) throw new ApiError('BLOCKED_TEXT');
  }

  private checkedName(name: string): string {
    const checked = validateBoardName(name);
    if (!checked.ok) throw new ApiError('VALIDATION_FAILED', { field: 'name', rule: checked.rule });
    this.screen(checked.name);
    return checked.name;
  }

  // ---------------------------------------------------------------------------------------------
  // Items

  /** An idea source a member may save: the P8 public image rule and no block either way. */
  private async source(runner: Runner, me: string, imageId: string): Promise<ImageSource> {
    const visible = sql.raw(`(${imagePublicSql('pi', 'f', 'pp', 'pr', 'u')}
      AND NOT ${blockedBetweenSql('u.id', 'v.viewer_id')})`);
    const rows = (await runner.execute(sql`
      SELECT pi.id AS portfolio_image_id, pp.title AS project_title,
             pp.room_type AS room_type,
             pr.display_name AS pro_name, f.placeholder_hash, f.variants_meta
        FROM portfolio_images pi
        CROSS JOIN (SELECT ${me}::uuid AS viewer_id) v
        JOIN files f ON f.id = pi.file_id
        JOIN portfolio_projects pp ON pp.id = pi.project_id
        JOIN professionals pr ON pr.id = pp.professional_id
        JOIN users u ON u.id = pr.user_id
       WHERE pi.id = ${imageId} AND ${visible}`)) as unknown as ImageSource[];
    const row = rows[0];
    if (!row) throw new ApiError('BOARD_ITEM_SOURCE_UNAVAILABLE');
    return row;
  }

  private async counts(runner: Runner, boardId: string) {
    const [row] = (await runner.execute(sql`
      SELECT count(*)::int AS items, count(*) FILTER (WHERE kind = 'note')::int AS notes,
             coalesce(max(sort_order), -1)::int AS max_sort
        FROM board_items WHERE board_id = ${boardId}`)) as unknown as {
      items: number;
      notes: number;
      max_sort: number;
    }[];
    return row!;
  }

  private async checkLimits(runner: Runner, boardId: string, kind: string) {
    const limits = await this.access.limits();
    const c = await this.counts(runner, boardId);
    if (c.items >= limits.items_per_board) {
      throw new ApiError('BOARD_ITEM_LIMIT_REACHED', { limit: limits.items_per_board });
    }
    if (kind === 'note' && c.notes >= limits.notes_per_board) {
      throw new ApiError('BOARD_NOTE_LIMIT_REACHED', { limit: limits.notes_per_board });
    }
    return c;
  }

  private async noteLength(text: string) {
    const limits = await this.access.limits();
    if ([...text].length > limits.note_length) {
      throw new ApiError('VALIDATION_FAILED', { field: 'note_text', rule: 'too_long' });
    }
  }

  private async existing(
    tx: Tx,
    me: string,
    boardId: string,
    imageId: string,
    column:
      | 'portfolio_image_id'
      | 'studio_design_id'
      | 'product_id'
      | 'ai_run_output_id' = 'portfolio_image_id',
  ) {
    const [dup] = (await tx.execute(sql`
      SELECT id FROM board_items
       WHERE board_id = ${boardId} AND ${sql.raw(column)} = ${imageId}`)) as unknown as {
      id: string;
    }[];
    if (!dup) return null;
    return toItem((await loadItem(tx, me, dup.id))!, this.storage);
  }

  async addItem(
    actor: UserActor,
    boardId: string,
    body: AddBoardItem,
    key: string | undefined,
  ): Promise<{ status: number; body: AddBoardItemResult; replayed: boolean }> {
    await this.access.assertOn();
    const me = actor.userId;
    if (!WRITABLE.has(body.kind))
      throw new ApiError('BOARD_ITEM_KIND_UNAVAILABLE', { kind: body.kind });
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /boards/:id/items', key, body: { board: boardId, ...body } },
        async () => {
          const board = await this.access.owned(tx, me, boardId, true);
          let suggested = false;
          let snapshot: schema.BoardItemSnapshot = {};
          let insert;
          const counts = await this.checkLimits(tx, boardId, body.kind);
          const sort = counts.max_sort + 1;
          if (body.kind === 'idea') {
            const src = await this.source(tx, me, body.portfolio_image_id);
            const dup = await this.existing(tx, me, boardId, src.portfolio_image_id);
            if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
            const suggestion = await this.suggestion(actor, src.room_type ?? undefined);
            suggested = suggestion.board_id === board.id;
            snapshot = {
              title: src.project_title.slice(0, 80),
              professional_name: src.pro_name.slice(0, 80),
              placeholder_hash: src.placeholder_hash,
              ...displaySize(src.variants_meta),
            };
            insert = sql`INSERT INTO board_items (board_id, kind, portfolio_image_id, snapshot, sort_order, added_by_user_id)
              VALUES (${boardId}, 'idea', ${src.portfolio_image_id}, ${JSON.stringify(snapshot)}::jsonb, ${sort}, ${me})`;
          } else if (body.kind === 'library_design') {
            // TC-15 (D-EV-02): only while the design passes the one library rule (D-TC-47).
            const design = (await this.library.designs([body.design_id])).get(body.design_id);
            if (!design) throw new ApiError('BOARD_ITEM_SOURCE_UNAVAILABLE');
            const dup = await this.existing(tx, me, boardId, design.id, 'studio_design_id');
            if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
            const suggestion = await this.suggestion(actor, design.room ?? undefined);
            suggested = suggestion.board_id === board.id;
            snapshot = {
              title: design.title.slice(0, 80),
              professional_name: design.source_name.slice(0, 80),
              placeholder_hash: design.image.placeholder_hash,
              w: design.image.width,
              h: design.image.height,
            };
            insert = sql`INSERT INTO board_items (board_id, kind, studio_design_id, snapshot, sort_order, added_by_user_id)
              VALUES (${boardId}, 'library_design', ${design.id}, ${JSON.stringify(snapshot)}::jsonb, ${sort}, ${me})`;
          } else if (body.kind === 'product') {
            // EC-019 (D-EC-1902): only a listed product (approved, permission in force, not
            // retired) and only while `catalogue` is on; the snapshot keeps its name and brand.
            const [card] = await this.catalogue.listedCards([body.product_id]);
            if (!card) throw new ApiError('BOARD_ITEM_SOURCE_UNAVAILABLE');
            const dup = await this.existing(tx, me, boardId, card.id, 'product_id');
            if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
            snapshot = {
              title: card.name.slice(0, 80),
              professional_name: card.brand.slice(0, 80),
              placeholder_hash: null,
              w: null,
              h: null,
            };
            insert = sql`INSERT INTO board_items (board_id, kind, product_id, snapshot, sort_order, added_by_user_id)
              VALUES (${boardId}, 'product', ${card.id}, ${JSON.stringify(snapshot)}::jsonb, ${sort}, ${me})`;
          } else if (body.kind === 'note') {
            await this.noteLength(body.note_text);
            this.screen(body.note_text);
            insert = sql`INSERT INTO board_items (board_id, kind, note_text, sort_order, added_by_user_id)
              VALUES (${boardId}, 'note', ${body.note_text}, ${sort}, ${me})`;
          } else if (body.kind === 'colour_swatch') {
            insert = sql`INSERT INTO board_items (board_id, kind, swatch, sort_order, added_by_user_id)
              VALUES (${boardId}, 'colour_swatch', ${JSON.stringify(body.swatch)}::jsonb, ${sort}, ${me})`;
          } else {
            throw new ApiError('BOARD_ITEM_KIND_UNAVAILABLE', { kind: body.kind });
          }
          const [row] = (await tx.execute(sql`${insert} RETURNING id`)) as unknown as {
            id: string;
          }[];
          await this.access.touch(tx, boardId);
          await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_item_added', {
            board_id: boardId,
            kind: body.kind,
            suggested,
          });
          const item = await toItem((await loadItem(tx, me, row!.id))!, this.storage);
          return {
            status: 201,
            resourceType: 'board_item',
            resourceId: row!.id,
            body: { item, suggested, already_present: false },
          };
        },
        async (_type, id) => {
          const row = await loadItem(tx, me, id);
          if (!row) throw new ApiError('NOT_FOUND');
          return {
            item: await toItem(row, this.storage),
            suggested: false,
            already_present: false,
          };
        },
      ),
    );
  }

  /** Renumbers a board's items 0..n in their current order, optionally placing one at `index`. */
  private async repack(tx: Tx, boardId: string, moving?: { id: string; index: number }) {
    const rows = (await tx.execute(sql`
      SELECT id FROM board_items WHERE board_id = ${boardId}
       ORDER BY sort_order, created_at, id`)) as unknown as { id: string }[];
    let ids = rows.map((r) => r.id);
    if (moving) {
      ids = ids.filter((x) => x !== moving.id);
      ids.splice(Math.min(moving.index, ids.length), 0, moving.id);
    }
    for (const [i, id] of ids.entries()) {
      await tx.execute(
        sql`UPDATE board_items SET sort_order = ${i} WHERE id = ${id} AND sort_order <> ${i}`,
      );
    }
  }

  async updateItem(
    actor: UserActor,
    boardId: string,
    itemId: string,
    body: UpdateBoardItem,
  ): Promise<BoardItem> {
    await this.access.assertOn();
    const me = actor.userId;
    const itemNote = this.checkedItemNote(body.item_note);
    return this.db.transaction(async (tx) => {
      await this.access.owned(tx, me, boardId, true);
      const [item] = (await tx.execute(sql`
        SELECT id, kind, portfolio_image_id, studio_design_id, product_id, ai_run_output_id FROM board_items
         WHERE id = ${itemId} AND board_id = ${boardId} FOR UPDATE`)) as unknown as {
        id: string;
        kind: string;
        portfolio_image_id: string | null;
        studio_design_id: string | null;
        product_id: string | null;
        ai_run_output_id: string | null;
      }[];
      if (!item) throw new ApiError('NOT_FOUND');
      if (itemNote !== undefined) {
        await tx.execute(sql`UPDATE board_items SET item_note = ${itemNote} WHERE id = ${itemId}`);
        // D-A3-19: the kind and whether a note is left, never the text.
        await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_item_noted', {
          board_id: boardId,
          kind: item.kind as Exclude<BoardItemKind, 'post'>,
          has_note: itemNote !== null,
        });
      }
      if (body.liked_aspects !== undefined) {
        // The whole set replaces the last one, without duplicates, in the contract's order.
        const set = new Set<BoardLikedAspect>(body.liked_aspects);
        const aspects = BOARD_LIKED_ASPECTS.filter((a) => set.has(a));
        await tx.execute(sql`
          UPDATE board_items
             SET liked_aspects = ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(aspects)}::jsonb))::text[]
           WHERE id = ${itemId}`);
      }
      if (body.note_text !== undefined) {
        if (item.kind !== 'note') {
          throw new ApiError('VALIDATION_FAILED', { field: 'note_text', rule: 'not_a_note' });
        }
        await this.noteLength(body.note_text);
        this.screen(body.note_text);
        await tx.execute(
          sql`UPDATE board_items SET note_text = ${body.note_text} WHERE id = ${itemId}`,
        );
      }
      let current = boardId;
      if (body.move_to_board_id !== undefined && body.move_to_board_id !== boardId) {
        const target = body.move_to_board_id;
        // Lock both boards in id order so two opposite moves cannot deadlock.
        await this.access.owned(tx, me, target, true);
        if (item.portfolio_image_id) {
          const dup = await this.existing(tx, me, target, item.portfolio_image_id);
          if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
        }
        if (item.studio_design_id) {
          const dup = await this.existing(
            tx,
            me,
            target,
            item.studio_design_id,
            'studio_design_id',
          );
          if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
        }
        if (item.product_id) {
          const dup = await this.existing(tx, me, target, item.product_id, 'product_id');
          if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
        }
        // T2-3b: one concept picture per board (board_items_ai_uq), answered as a duplicate.
        if (item.ai_run_output_id) {
          const dup = await this.existing(
            tx,
            me,
            target,
            item.ai_run_output_id,
            'ai_run_output_id',
          );
          if (dup) throw new ApiError('BOARD_ITEM_EXISTS', { item: dup });
        }
        const c = await this.checkLimits(tx, target, item.kind);
        await tx.execute(sql`
          UPDATE board_items SET board_id = ${target}, sort_order = ${c.max_sort + 1} WHERE id = ${itemId}`);
        await tx.execute(sql`
          UPDATE boards SET cover_item_id = NULL WHERE id = ${boardId} AND cover_item_id = ${itemId}`);
        await this.repack(tx, boardId);
        await this.access.touch(tx, target);
        current = target;
      }
      if (body.sort_order !== undefined) {
        await this.repack(tx, current, { id: itemId, index: body.sort_order });
      }
      await this.access.touch(tx, boardId);
      return toItem((await loadItem(tx, me, itemId))!, this.storage);
    });
  }

  async removeItem(actor: UserActor, boardId: string, itemId: string): Promise<void> {
    await this.access.assertOn();
    await this.db.transaction(async (tx) => {
      await this.access.owned(tx, actor.userId, boardId, true);
      const [removed] = (await tx.execute(sql`
        DELETE FROM board_items WHERE id = ${itemId} AND board_id = ${boardId}
        RETURNING kind`)) as unknown as { kind: BoardItemKind }[];
      if (!removed) throw new ApiError('NOT_FOUND');
      await this.repack(tx, boardId);
      await this.access.touch(tx, boardId);
      // D-A3-19: the kind only, never the note text or the swatch name.
      await this.events.write(
        tx,
        { userId: actor.userId, role: actor.activeRole },
        'board_item_removed',
        // A `post` row cannot exist: WRITABLE refuses the kind until posts ship (D-TC-91).
        { board_id: boardId, kind: removed.kind as Exclude<BoardItemKind, 'post'> },
      );
    });
  }
}
