import { Inject, Injectable } from '@nestjs/common';
import type { BoardExport, CreateBoardExport } from '@tatva/contracts';
import { BOARD_EXPORT_JOB, type BoardExportData, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { EXPORT_JOBS, STORAGE } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { BoardAccess } from './board-access';

interface ExportRow {
  id: string;
  board_id: string;
  status: BoardExport['status'];
  progress_done: number;
  progress_total: number;
  page_count: number | null;
  byte_size: number | null;
  failure_reason: BoardExport['failure_reason'];
  created_at: string;
  storage_key: string | null;
  file_id: string | null;
  board_name: string;
}

/** "Living room, Sector 56, Tatva board.pdf" (prompt 62.2), safe for a phone's file system. */
export function exportFileName(boardName: string): string {
  const safe = [...boardName]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return `${safe || 'Board'}, Tatva board.pdf`;
}

/**
 * A4 B-07 PDF export (Part 11 phase 11.5; D-A4-12 to D-A4-15, D-A4-31). Owner only, while
 * `features.board_export` is on (404 otherwise, like every switched-off board route). One active
 * export per board: a second request returns the running one. The ready file is handed out as a
 * short-lived signed URL; `DELETE` removes it at once, and J-25's sweep removes anything left.
 */
@Injectable()
export class ExportsService {
  constructor(
    private readonly access: BoardAccess,
    private readonly settings: SettingsService,
    private readonly events: ServerEventsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EXPORT_JOBS) private readonly jobs: Queue,
  ) {}

  private get db() {
    return this.access.db.db;
  }

  private async setting() {
    const s = await this.settings.get(SETTING.boardExport.key, SETTING.boardExport.schema);
    if (!s.enabled) throw new ApiError('NOT_FOUND');
    return s;
  }

  private async row(boardId: string, exportId: string): Promise<ExportRow> {
    const rows = (await this.db.execute(sql`
      SELECT e.id, e.board_id, e.status, e.progress_done, e.progress_total, e.page_count, e.byte_size,
             e.failure_reason,
             to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
             f.storage_key, e.file_id, b.name AS board_name
        FROM board_exports e
        JOIN boards b ON b.id = e.board_id
        LEFT JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
       WHERE e.id = ${exportId} AND e.board_id = ${boardId}`)) as unknown as ExportRow[];
    const row = rows[0];
    if (!row) throw new ApiError('BOARD_EXPORT_NOT_FOUND');
    return row;
  }

  private async view(row: ExportRow, ttl: number): Promise<BoardExport> {
    let url: string | null = null;
    let expires: string | null = null;
    if (row.status === 'ready' && row.storage_key) {
      const signed = await this.storage.signedRead(row.storage_key, 'application/pdf', ttl);
      url = signed.url;
      expires = signed.expiresAt.toISOString();
    }
    return {
      id: row.id,
      board_id: row.board_id,
      status: row.status,
      progress_done: row.progress_done,
      progress_total: row.progress_total,
      page_count: row.page_count,
      byte_size: row.byte_size,
      file_name: exportFileName(row.board_name),
      url,
      url_expires_at: expires,
      failure_reason: row.failure_reason,
      created_at: row.created_at,
    };
  }

  async create(
    actor: UserActor,
    boardId: string,
    body: CreateBoardExport,
  ): Promise<{ status: number; body: BoardExport }> {
    await this.access.assertOn();
    const s = await this.setting();
    const me = actor.userId;
    const created = await this.db.transaction(async (tx) => {
      await this.access.owned(tx, me, boardId, true);
      const [active] = (await tx.execute(sql`
        SELECT id FROM board_exports
         WHERE board_id = ${boardId} AND status IN ('queued', 'preparing')`)) as unknown as {
        id: string;
      }[];
      if (active) return { id: active.id, fresh: false };
      const [row] = (await tx.execute(sql`
        INSERT INTO board_exports (board_id, requested_by_user_id, options)
        VALUES (${boardId}, ${me}, ${JSON.stringify(body)}::jsonb)
        RETURNING id`)) as unknown as { id: string }[];
      await this.events.write(
        tx,
        { userId: me, role: actor.activeRole },
        'board_export_requested',
        {
          board_id: boardId,
          include_sources: body.include_sources,
          include_notes: body.include_notes,
        },
      );
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const data: BoardExportData = { export_id: created.id };
      await this.jobs.add(BOARD_EXPORT_JOB, data, { jobId: `j25-${created.id}` });
    }
    return {
      status: created.fresh ? 202 : 200,
      body: await this.view(await this.row(boardId, created.id), s.url_ttl_seconds),
    };
  }

  async get(actor: UserActor, boardId: string, exportId: string): Promise<BoardExport> {
    await this.access.assertOn();
    const s = await this.setting();
    await this.access.owned(this.db, actor.userId, boardId);
    return this.view(await this.row(boardId, exportId), s.url_ttl_seconds);
  }

  /** Cancels a running export, or removes a ready PDF once the phone has it (D-A4-13). */
  async remove(actor: UserActor, boardId: string, exportId: string): Promise<void> {
    await this.access.assertOn();
    await this.setting();
    const me = actor.userId;
    await this.access.owned(this.db, me, boardId);
    const row = await this.row(boardId, exportId);
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM board_exports WHERE id = ${row.id}`);
      if (row.file_id) {
        await tx.execute(
          sql`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${row.file_id}`,
        );
      }
      if (row.status === 'ready') {
        await this.events.write(
          tx,
          { userId: me, role: actor.activeRole },
          'board_export_delivered',
          {
            board_id: boardId,
            page_count: row.page_count ?? 0,
          },
        );
      }
    });
    if (row.storage_key) await this.storage.remove(row.storage_key);
  }
}
