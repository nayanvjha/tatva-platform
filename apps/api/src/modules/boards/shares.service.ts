import { Inject, Injectable } from '@nestjs/common';
import type {
  BoardDetails,
  BoardExtras,
  BoardItem,
  CreateShare,
  Share,
  ShareList,
  SharedBoardDetail,
} from '@tatva/contracts';
import { shortPersonName } from '@tatva/core';
import { blockedBetweenSql, type schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { STORAGE } from '../../infra/infra.module';
import { LibraryReader } from '../library/library-reader';
import { isoSql } from '../discovery/cards';
import { loadConversation, type Runner } from '../conversations/conversation-views';
import { ConversationsService } from '../conversations/conversations.service';
import { BoardAccess } from './board-access';
import {
  BOARD_COLUMNS,
  colourFamilies,
  loadItems,
  readExtras,
  paletteOf,
  toCard,
  toItem,
  type BoardRow,
  readDetails,
} from './views';

const iso = (column: string) => sql.raw(isoSql(column));

interface ShareRow {
  id: string;
  kind: 'conversation' | 'link';
  conversation_id: string | null;
  created_at: string;
  revoked_at: string | null;
}

const SHARE_COLUMNS = sql`s.id, s.kind, s.conversation_id,
  ${iso('s.created_at')} AS created_at, ${iso('s.revoked_at')} AS revoked_at`;

/**
 * MB-3 board shares (prompt 04 MB-3-T09): share into one conversation (link shares are not built,
 * OD-12), stop sharing, and the recipient's read-only view (B-06). The card is posted through the
 * conversations service in the share's transaction.
 */
@Injectable()
export class SharesService {
  constructor(
    private readonly access: BoardAccess,
    private readonly conversations: ConversationsService,
    private readonly idempotency: IdempotencyService,
    private readonly events: ServerEventsService,
    private readonly library: LibraryReader,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  private get db() {
    return this.access.db.db;
  }

  private async loadShare(runner: Runner, id: string): Promise<Share> {
    const [row] = (await runner.execute(sql`
      SELECT ${SHARE_COLUMNS} FROM board_shares s WHERE s.id = ${id}`)) as unknown as ShareRow[];
    return row!;
  }

  async list(actor: UserActor, boardId: string): Promise<ShareList> {
    await this.access.assertOn();
    await this.access.owned(this.db, actor.userId, boardId);
    const rows = (await this.db.execute(sql`
      SELECT ${SHARE_COLUMNS} FROM board_shares s
       WHERE s.board_id = ${boardId} AND s.revoked_at IS NULL
       ORDER BY s.created_at DESC, s.id DESC`)) as unknown as ShareRow[];
    return { data: rows };
  }

  async create(
    actor: UserActor,
    boardId: string,
    body: CreateShare,
    key: string | undefined,
  ): Promise<{ status: number; body: Share; replayed: boolean }> {
    await this.access.assertOn();
    if (body.kind !== 'conversation') throw new ApiError('BOARD_SHARE_KIND_UNAVAILABLE');
    const me = actor.userId;
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /boards/:id/shares', key, body: { board: boardId, ...body } },
        async () => {
          const board = await this.access.owned(tx, me, boardId, true);
          const { row, side } = await this.conversations.shareTarget(
            tx,
            actor,
            body.conversation_id,
          );
          // Idempotent on the target: one active share per board and conversation (D-MB3-09).
          const [active] = (await tx.execute(sql`
            SELECT id FROM board_shares
             WHERE board_id = ${boardId} AND conversation_id = ${row.id} AND kind = 'conversation'
               AND revoked_at IS NULL`)) as unknown as { id: string }[];
          if (active) {
            return {
              status: 200,
              resourceType: 'board_share',
              resourceId: active.id,
              body: await this.loadShare(tx, active.id),
            };
          }
          const [share] = (await tx.execute(sql`
            INSERT INTO board_shares (board_id, kind, conversation_id, created_by)
            VALUES (${boardId}, 'conversation', ${row.id}, ${me}) RETURNING id`)) as unknown as {
            id: string;
          }[];
          const items = await loadItems(tx, me, [boardId]);
          const card = await toCard(board, items, this.storage);
          const coverRow = board.cover_item_id
            ? items.find((i) => i.id === board.cover_item_id && i.available)
            : undefined;
          const coverFile = (coverRow ?? items.find((i) => i.kind === 'idea' && i.available))?.file;
          const snapshot: schema.BoardCardSnapshot = {
            board_id: boardId,
            share_id: share!.id,
            title: board.name,
            item_count: card.item_count,
            room_type: board.room_type,
            cover_file_id: coverFile?.id ?? null,
          };
          await this.conversations.insertBoardCard(tx, row, side, me, snapshot, body.message);
          await this.events.write(tx, { userId: me, role: actor.activeRole }, 'board_shared', {
            board_id: boardId,
            conversation_id: row.id,
          });
          return {
            status: 201,
            resourceType: 'board_share',
            resourceId: share!.id,
            body: await this.loadShare(tx, share!.id),
          };
        },
        async (_type, id) => this.loadShare(tx, id),
      ),
    );
  }

  async revoke(actor: UserActor, boardId: string, shareId: string): Promise<void> {
    await this.access.assertOn();
    await this.db.transaction(async (tx) => {
      await this.access.owned(tx, actor.userId, boardId, true);
      // `was_live` from the row before the update: a repeat revoke is a 204 with no second event.
      const [row] = (await tx.execute(sql`
        UPDATE board_shares s SET revoked_at = coalesce(s.revoked_at, now())
          FROM board_shares before
         WHERE s.id = ${shareId} AND s.board_id = ${boardId} AND before.id = s.id
        RETURNING s.conversation_id, before.revoked_at IS NULL AS was_live`)) as unknown as {
        conversation_id: string | null;
        was_live: boolean;
      }[];
      if (!row) throw new ApiError('BOARD_SHARE_NOT_FOUND');
      // D-A3-19: the board and the conversation only; link shares (OD-12) carry no conversation.
      if (row.was_live && row.conversation_id) {
        await this.events.write(
          tx,
          { userId: actor.userId, role: actor.activeRole },
          'board_share_revoked',
          { board_id: boardId, conversation_id: row.conversation_id },
        );
      }
    });
  }

  /**
   * B-06: the caller takes part in the conversation, an unrevoked share of the board into it
   * exists, the board is live, its owner is active and neither side has blocked the other. Every
   * miss is the same 404 BOARD_SHARE_NOT_FOUND, with no owner or board name (prompt 61 §61.5).
   */
  async sharedView(
    actor: UserActor,
    conversationId: string,
    boardId: string,
  ): Promise<SharedBoardDetail> {
    const me = actor.userId;
    const { board, conversation } = await this.resolveShared(actor, conversationId, boardId);
    const limits = await this.access.limits();
    const items = await loadItems(this.db, me, [board.id]);
    const families = await colourFamilies(this.db);
    const resolved: BoardItem[] = [];
    for (const i of items) resolved.push(await toItem(i, this.storage));
    // The professional of the conversation is named as on the profile; a homeowner as "Priya M."
    // (prompt 61 B-06); never a user id, phone or email.
    const ownerName = this.ownerName(board, conversation);
    if (board.owner_user_id !== me) {
      await this.db.transaction((tx) =>
        this.events.write(tx, { userId: me, role: actor.activeRole }, 'shared_board_opened', {
          board_id: board.id,
          conversation_id: conversationId,
        }),
      );
    }
    const card = await toCard(board, items, this.storage);
    // TB-6 (D-TB-41, seam with Track B): for the person a board is shared with, an AI-made board says
    // so; the owner's own views keep `shared` winning. A value inside the existing enum.
    if (board.owner_user_id !== me && board.made_with_ai) card.tag = 'made_with_ai';
    return {
      ...card,
      items: resolved,
      palette: paletteOf(items, families, limits.palette_colours, limits.palette_merge_distance),
      read_only: true,
      owner_name: ownerName,
      conversation_id: conversationId,
    };
  }

  /**
   * TC-6a (D-TC-92): the board description for B-06, under the B-06 access rule (the same 404 for
   * every miss, as the board itself).
   */
  async sharedDetails(
    actor: UserActor,
    conversationId: string,
    boardId: string,
  ): Promise<BoardDetails> {
    const { board } = await this.resolveShared(actor, conversationId, boardId);
    return readDetails(this.db, board.id);
  }

  /** TC-15 (D-EV-02, D-EV-04): B-06's library designs and notes, under the B-06 access rule. */
  async sharedExtras(
    actor: UserActor,
    conversationId: string,
    boardId: string,
  ): Promise<BoardExtras> {
    const { board } = await this.resolveShared(actor, conversationId, boardId);
    return readExtras(this.db, board.id, (ids) => this.library.designs(ids));
  }

  /**
   * The B-06 access rule (also used by the A4 recipient canvas, D-A4-04): the caller takes part
   * in the conversation, an unrevoked share of the board into it exists, the board is live, its
   * owner is active and neither side has blocked the other. Every miss is the same 404.
   */
  async resolveShared(actor: UserActor, conversationId: string, boardId: string) {
    await this.access.assertOn();
    const me = actor.userId;
    const conversation = await loadConversation(this.db, conversationId, me);
    if (!conversation) throw new ApiError('BOARD_SHARE_NOT_FOUND');
    const notBlocked = sql.raw(`NOT ${blockedBetweenSql('b.owner_user_id', 'v.me')}`);
    const rows = (await this.db.execute(sql`
      SELECT ${BOARD_COLUMNS}, ou.name AS owner_name
        FROM boards b
        CROSS JOIN (SELECT ${me}::uuid AS me) v
        JOIN users ou ON ou.id = b.owner_user_id
       WHERE b.id = ${boardId} AND b.deleted_at IS NULL AND ou.status = 'active'
         AND (b.owner_user_id = ${conversation.homeowner_user_id}
              OR b.owner_user_id = ${conversation.pro_user_id})
         AND EXISTS (SELECT 1 FROM board_shares s
                      WHERE s.board_id = b.id AND s.conversation_id = ${conversationId}
                        AND s.kind = 'conversation' AND s.revoked_at IS NULL)
         AND ${notBlocked}`)) as unknown as (BoardRow & { owner_name: string | null })[];
    const board = rows[0];
    if (!board) throw new ApiError('BOARD_SHARE_NOT_FOUND');
    return { board, conversation };
  }

  /** The professional of the conversation as on the profile; a homeowner as "Priya M." (prompt 61). */
  ownerName(
    board: { owner_user_id: string; owner_name: string | null },
    conversation: { pro_user_id: string; display_name: string },
  ): string | null {
    return board.owner_user_id === conversation.pro_user_id
      ? conversation.display_name
      : shortPersonName(board.owner_name);
  }
}
