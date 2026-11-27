import { Inject, Injectable } from '@nestjs/common';
import type {
  BoardCanvas,
  BoardCanvasView,
  BoardItem,
  CopyBoard,
  CopyBoardResult,
  Placement,
  PutBoardCanvas,
  SharedBoardCanvas,
} from '@tatva/contracts';
import {
  cleanCanvas,
  composeMoodboardCanvas,
  screenText,
  type CanvasDoc,
  type NoteSection,
} from '@tatva/core';
import type { Storage } from '@tatva/storage';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { STORAGE } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { BoardAccess } from './board-access';
import { SharesService } from './shares.service';
import { loadItems, toItem, type BoardRow, type ItemRow } from './views';

interface CanvasRow {
  version: number;
  orientation: CanvasDoc['orientation'];
  background: CanvasDoc['background'];
  placements: Placement[];
  updated_at: string | null;
}

const NAME_MAX = 60;
const COPY_SUFFIX = ' (copy)';

/**
 * A4 board canvas (Part 11; A4-PLAN sections 4 and 5; D-A4-01 to D-A4-05, D-A4-17). One document
 * per board in `board_canvases`. Reads and writes drop placements whose item left the board and
 * clamp every box (`cleanCanvas` in `@tatva/core`), so the server never trusts the phone. A
 * suspended owner reads (B-04 opens read-only) and never writes (MVP-D-080).
 */
@Injectable()
export class CanvasService {
  constructor(
    private readonly access: BoardAccess,
    private readonly shares: SharesService,
    private readonly settings: SettingsService,
    private readonly idempotency: IdempotencyService,
    private readonly events: ServerEventsService,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  private get db() {
    return this.access.db.db;
  }

  private async row(runner: Runner, boardId: string, lock = false): Promise<CanvasRow | null> {
    const rows = (await runner.execute(sql`
      SELECT version, orientation, background, placements,
             to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS updated_at
        FROM board_canvases WHERE board_id = ${boardId}
        ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as CanvasRow[];
    return rows[0] ?? null;
  }

  /** The board's items for a viewer, and the clean canvas built from the stored row. */
  private async build(
    runner: Runner,
    viewer: string,
    boardId: string,
    stored: CanvasRow | null,
    composeAs: string | null = null,
  ): Promise<{ canvas: BoardCanvas; items: BoardItem[]; dropped: number }> {
    const rows = await loadItems(runner, viewer, [boardId]);
    const items: BoardItem[] = [];
    for (const r of rows) items.push(await toItem(r, this.storage));
    // T2-2: an older made-with-AI board (saved before boards were composed at creation) opens laid
    // out rather than blank while its page was never arranged: no row, or an empty row from the
    // phone's first autosave (version 1 at most). Nothing is stored here; the member's next save is
    // a normal PUT against the same version. Only `get` asks for this, so a PUT answer and the
    // export job see exactly what is stored.
    const empty = !stored || (stored.placements.length === 0 && stored.version <= 1);
    const doc: CanvasDoc =
      composeAs !== null && empty && rows.length > 0
        ? composed(composeAs, rows)
        : stored
          ? {
              orientation: stored.orientation,
              background: stored.background,
              placements: stored.placements,
            }
          : { orientation: 'landscape', background: 'ivory', placements: [] };
    const clean = cleanCanvas(doc, new Set(items.map((i) => i.id)));
    return {
      canvas: {
        board_id: boardId,
        version: stored?.version ?? 0,
        orientation: clean.doc.orientation,
        background: clean.doc.background,
        placements: clean.doc.placements,
        updated_at: stored?.updated_at ?? null,
      },
      items,
      dropped: clean.dropped,
    };
  }

  private async view(
    runner: Runner,
    actor: UserActor,
    board: BoardRow,
    stored: CanvasRow | null,
    compose = false,
  ): Promise<BoardCanvasView> {
    const limits = await this.access.limits();
    const exportSetting = await this.settings.get(
      SETTING.boardExport.key,
      SETTING.boardExport.schema,
    );
    const built = await this.build(
      runner,
      actor.userId,
      board.id,
      stored,
      compose && board.made_with_ai ? board.name : null,
    );
    return {
      canvas: built.canvas,
      board_name: board.name,
      items: built.items,
      limits: {
        placements: limits.placements_per_canvas,
        large_at: limits.canvas_large_at,
        undo_steps: limits.undo_steps,
      },
      export_enabled: exportSetting.enabled,
      read_only: actor.status !== 'active',
      dropped: built.dropped,
    };
  }

  async get(actor: UserActor, boardId: string): Promise<BoardCanvasView> {
    await this.access.assertOn();
    const board = await this.access.owned(this.db, actor.userId, boardId);
    return this.view(this.db, actor, board, await this.row(this.db, boardId), true);
  }

  /** Placement ids are unique within a canvas (D-A4-24); the cap is the policy number (D-A4-06). */
  private async check(placements: Placement[]): Promise<void> {
    const ids = new Set(placements.map((p) => p.id));
    if (ids.size !== placements.length) {
      throw new ApiError('BOARD_CANVAS_INVALID', { rule: 'duplicate_placement_id' });
    }
    const limits = await this.access.limits();
    if (placements.length > limits.placements_per_canvas) {
      throw new ApiError('BOARD_CANVAS_LIMIT_REACHED', { limit: limits.placements_per_canvas });
    }
    // TC-15 (D-EV-05, closes C-BL-06): a label is screened like a board description (phones and
    // links); 422 BLOCKED_TEXT, the text never echoed or logged.
    for (const p of placements) {
      if (p.kind === 'label' && screenText(p.text) !== null) throw new ApiError('BLOCKED_TEXT');
    }
  }

  private async write(
    tx: Tx,
    actor: UserActor,
    boardId: string,
    doc: CanvasDoc,
    version: number,
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO board_canvases (board_id, version, orientation, background, placements, updated_by_user_id)
      VALUES (${boardId}, ${version}, ${doc.orientation}, ${doc.background},
              ${JSON.stringify(doc.placements)}::jsonb, ${actor.userId})
      ON CONFLICT (board_id) DO UPDATE SET
        version = EXCLUDED.version, orientation = EXCLUDED.orientation,
        background = EXCLUDED.background, placements = EXCLUDED.placements,
        updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = clock_timestamp()`);
  }

  /**
   * B-04 autosave: the whole document against `base_version`. A stale version answers 409
   * BOARD_CANVAS_CONFLICT with the server copy and its items, so the phone can offer Keep this
   * phone's version, Use the other version or Keep both (D-A4-17).
   */
  async put(actor: UserActor, boardId: string, body: PutBoardCanvas): Promise<BoardCanvasView> {
    await this.access.assertOn();
    await this.check(body.placements);
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const board = await this.access.owned(tx, me, boardId, true);
      const stored = await this.row(tx, boardId, true);
      const current = stored?.version ?? 0;
      if (body.base_version !== current) {
        const server = await this.build(tx, me, boardId, stored);
        throw new ApiError('BOARD_CANVAS_CONFLICT', {
          canvas: server.canvas,
          items: server.items,
        });
      }
      const rows = await loadItems(tx, me, [boardId]);
      const clean = cleanCanvas(
        {
          orientation: body.orientation,
          background: body.background,
          placements: body.placements,
        },
        new Set(rows.map((r) => r.id)),
      );
      await this.write(tx, actor, boardId, clean.doc, current + 1);
      await this.access.touch(tx, boardId);
      await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_canvas_saved', {
        board_id: boardId,
        placement_count: clean.doc.placements.length,
      });
      return this.view(tx, actor, board, await this.row(tx, boardId));
    });
  }

  /**
   * Conflict "Keep both" (D-A4-17): a new board "{name} (copy)" with the same items (not the
   * shares) and the given canvas, else the stored one, with item ids remapped. Counts against
   * the board limit like any new board.
   */
  async copy(
    actor: UserActor,
    boardId: string,
    body: CopyBoard,
    key: string | undefined,
  ): Promise<{ status: number; body: CopyBoardResult; replayed: boolean }> {
    await this.access.assertOn();
    if (body.canvas) await this.check(body.canvas.placements);
    const me = actor.userId;
    const limits = await this.access.limits();
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /boards/:id/copy', key, body: { board: boardId, ...body } },
        async () => {
          await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
          const source = await this.access.owned(tx, me, boardId);
          const [count] = (await tx.execute(sql`
            SELECT count(*)::int AS n FROM boards
             WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
          if (Number(count?.n ?? 0) >= limits.boards_per_user) {
            throw new ApiError('BOARD_LIMIT_REACHED', { limit: limits.boards_per_user });
          }
          const name = copyName(source.name);
          const [created] = (await tx.execute(sql`
            INSERT INTO boards (owner_user_id, name, room_type)
            SELECT ${me}, ${name}, room_type FROM boards WHERE id = ${boardId}
            RETURNING id`)) as unknown as { id: string }[];
          const newId = created!.id;
          const items = (await tx.execute(sql`
            SELECT id FROM board_items WHERE board_id = ${boardId}
             ORDER BY sort_order, created_at, id`)) as unknown as { id: string }[];
          const map = new Map<string, string>();
          for (const it of items) {
            const [copied] = (await tx.execute(sql`
              INSERT INTO board_items (board_id, kind, portfolio_image_id, product_id, ai_run_output_id,
                                       file_id, note_text, swatch, label_text, snapshot, sort_order,
                                       added_by_user_id, studio_design_id, item_note)
              SELECT ${newId}, kind, portfolio_image_id, product_id, ai_run_output_id, file_id,
                     note_text, swatch, label_text, snapshot, sort_order, ${me},
                     studio_design_id, item_note
                FROM board_items WHERE id = ${it.id}
              RETURNING id`)) as unknown as { id: string }[];
            map.set(it.id, copied!.id);
          }
          if (source.cover_item_id && map.has(source.cover_item_id)) {
            await tx.execute(sql`
              UPDATE boards SET cover_item_id = ${map.get(source.cover_item_id)!} WHERE id = ${newId}`);
          }
          const stored = await this.row(tx, boardId);
          const doc: CanvasDoc | null = body.canvas
            ? body.canvas
            : stored
              ? {
                  orientation: stored.orientation,
                  background: stored.background,
                  placements: stored.placements,
                }
              : null;
          if (doc) {
            const remapped: CanvasDoc = {
              ...doc,
              placements: doc.placements.map((p) =>
                p.kind === 'item' ? { ...p, item_id: map.get(p.item_id) ?? p.item_id } : p,
              ),
            };
            const clean = cleanCanvas(remapped, new Set(map.values()));
            await this.write(tx, actor, newId, clean.doc, 1);
          }
          await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_created', {
            board_id: newId,
            has_room: source.room_type !== null,
          });
          return {
            status: 201,
            resourceType: 'board',
            resourceId: newId,
            body: { board_id: newId, name },
          };
        },
        async (_type, id) => {
          const [row] = (await tx.execute(sql`
            SELECT name FROM boards WHERE id = ${id} AND owner_user_id = ${me}`)) as unknown as {
            name: string;
          }[];
          if (!row) throw new ApiError('NOT_FOUND');
          return { board_id: id, name: row.name };
        },
      ),
    );
  }

  /** B-07 for a recipient (B-06 "View arrangement", D-A4-15): the B-06 access rule, read-only. */
  async shared(
    actor: UserActor,
    conversationId: string,
    boardId: string,
  ): Promise<SharedBoardCanvas> {
    const { board, conversation } = await this.shares.resolveShared(actor, conversationId, boardId);
    const built = await this.build(
      this.db,
      actor.userId,
      board.id,
      await this.row(this.db, board.id),
    );
    return {
      canvas: built.canvas,
      board_name: board.name,
      items: built.items,
      owner_name: this.shares.ownerName(board, conversation),
      read_only: true,
    };
  }
}

/** "{name} (copy)", cutting the name so the whole stays within 60 characters. */
export function copyName(name: string): string {
  const chars = [...name];
  const room = NAME_MAX - COPY_SUFFIX.length;
  const base = chars.length > room ? chars.slice(0, room).join('').trimEnd() : name;
  return `${base}${COPY_SUFFIX}`;
}

const SECTIONS: readonly NoteSection[] = ['palette', 'material', 'direction', 'other'];

/** The composed page for an AI board's items (T2-2, T2-3b), in the items' saved order. */
export function composed(
  title: string,
  rows: Pick<ItemRow, 'id' | 'kind' | 'swatch' | 'note_text' | 'snapshot'>[],
): CanvasDoc {
  const swatches: { itemId: string; hex: string; name: string }[] = [];
  const notes: { itemId: string; text: string; section: NoteSection }[] = [];
  let image: { itemId: string; aspect: number } | null = null;
  for (const r of rows) {
    // T2-3b: the first AI picture is the hero, at the proportions kept in its snapshot.
    if (r.kind === 'ai_design') {
      if (!image) {
        const { w, h } = r.snapshot;
        image = { itemId: r.id, aspect: w && h ? w / h : 4 / 3 };
      }
      continue;
    }
    if ((r.kind === 'colour_swatch' || r.kind === 'material_swatch') && r.swatch) {
      if (swatches.length < 6)
        swatches.push({ itemId: r.id, hex: r.swatch.hex, name: r.swatch.name });
    } else if (r.kind === 'note' && r.note_text) {
      const raw = (r.snapshot as { section?: unknown }).section;
      const section = SECTIONS.find((x) => x === raw) ?? 'other';
      notes.push({ itemId: r.id, text: r.note_text, section });
    }
  }
  return composeMoodboardCanvas({ title, swatches, notes, image });
}
