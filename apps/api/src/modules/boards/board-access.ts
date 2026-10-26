import { Inject, Injectable } from '@nestjs/common';
import type { BoardsLimitsSetting } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { Runner } from '../conversations/conversation-views';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { BOARD_COLUMNS, type BoardRow } from './views';

/**
 * The two checks every board route makes (prompt 04 sections 7 and 10): the `features.boards`
 * switch (off answers 404 so nothing is discoverable) and ownership in the query itself (another
 * member's board is 404, never 403; there is no row-level security, MVP-D-104).
 */
@Injectable()
export class BoardAccess {
  constructor(
    @Inject(DB) readonly db: DbHandle,
    private readonly settings: SettingsService,
  ) {}

  async assertOn(): Promise<void> {
    const flag = await this.settings.get(SETTING.boardsFeatures.key, SETTING.boardsFeatures.schema);
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  limits(): Promise<BoardsLimitsSetting> {
    return this.settings.get(SETTING.boardsLimits.key, SETTING.boardsLimits.schema);
  }

  /** The caller's live board, optionally locked; 404 BOARD_NOT_FOUND for anything else. */
  async owned(runner: Runner, me: string, boardId: string, lock = false): Promise<BoardRow> {
    const rows = (await runner.execute(sql`
      SELECT ${BOARD_COLUMNS} FROM boards b
       WHERE b.id = ${boardId} AND b.owner_user_id = ${me} AND b.deleted_at IS NULL
       ${lock ? sql`FOR UPDATE OF b` : sql``}`)) as unknown as BoardRow[];
    const row = rows[0];
    if (!row) throw new ApiError('BOARD_NOT_FOUND');
    return row;
  }

  /** Marks the board as just edited (B-01 orders by it; the save suggestion reads it). */
  async touch(runner: Runner, boardId: string): Promise<void> {
    await runner.execute(
      sql`UPDATE boards SET last_edited_at = clock_timestamp() WHERE id = ${boardId}`,
    );
  }
}
