import { createHash } from 'node:crypto';
import { ntf40DedupeKey, ntf40HandoverPackReady } from '@tatva/core';
import { loadHandoverRecord, type SqlRunner } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { renderHandoverPdf, type HandoverPdfResult } from '../exports/handover-pdf';
import { emitMemberNotice } from '../push/member-notice';
import { loadFonts, pdfDate } from './board-export';

/**
 * Scenario 2 W4.02: the handover pack (`project-export` on the `exports` queue, three attempts). Claims
 * the `project_exports` row (a retry re-claims a row left `rendering`); reads the handover record with
 * the same `@tatva/db` read the API summary uses; renders the PDF; stores it as a private
 * `project_export` file owned by the requester with the SHA-256 of its bytes; marks the row ready and
 * tells the requester (NTF-40) in one transaction. A render failure before the last attempt puts the
 * row back to `queued` and throws, so BullMQ retries and nothing reaches `job_failures`; on the last
 * attempt the row is marked failed and the error is thrown for the final-failure record. A job no longer
 * in handover or closed, or a requester who left, fails at once with `project_gone`. Logs carry the
 * export id and the error name only.
 */
interface ExportRow {
  id: string;
  project_id: string;
  requested_by_user_id: string | null;
}

export interface ProjectExportDeps {
  sql: Sql;
  storage: Pick<Storage, 'write' | 'remove'>;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
  /** Tests swap the renderer to fail on purpose. */
  render?: typeof renderHandoverPdf;
  onRendered?: (result: HandoverPdfResult) => void;
  /** W4.05: EMAIL_PROVIDER is not disabled, so NTF-40 may also queue an email row. */
  emailNotices?: boolean;
  /** W4.06: the SMS template map while SMS notices are on (NTF-40 is not an SMS code today). */
  smsTemplates?: Readonly<Record<string, string>> | null;
}

class ProjectGone extends Error {
  constructor() {
    super('project gone');
    this.name = 'ProjectGone';
  }
}

/** postgres.js as the shared `SqlRunner` of `@tatva/db`. */
export const runnerOfSql =
  (sql: Sql): SqlRunner =>
  async (text, params) =>
    await sql.unsafe(text, params as never[]);

/** "4 Dec 2026" for an instant, or for a `YYYY-MM-DD` date read as a day in India. */
export function packDay(value: string): string {
  return pdfDate(new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00+05:30` : value));
}

export async function runProjectExport(
  deps: ProjectExportDeps,
  exportId: string,
  opts: { final: boolean } = { final: true },
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE project_exports SET status = 'rendering', stage = 'reading_record', updated_at = now()
     WHERE id = ${exportId} AND status IN ('queued', 'rendering')
    RETURNING id, project_id, requested_by_user_id`;
  if (!row) return 'skipped';
  const key = `exports/projects/${row.id}.pdf`;
  try {
    const record = await loadHandoverRecord(runnerOfSql(sql), row.project_id);
    if (
      !record ||
      (record.status !== 'handover' && record.status !== 'closed') ||
      !row.requested_by_user_id
    )
      throw new ProjectGone();
    await sql`UPDATE project_exports SET stage = 'drawing_pages', progress_total = 1, progress_done = 0,
                     updated_at = now() WHERE id = ${row.id} AND status = 'rendering'`;
    const render = deps.render ?? renderHandoverPdf;
    const result = await render(
      { record, date: pdfDate((deps.now ?? (() => new Date()))()), day: packDay },
      loadFonts(),
    );
    deps.onRendered?.(result);
    await sql`UPDATE project_exports SET stage = 'writing_file', progress_done = 1, updated_at = now()
               WHERE id = ${row.id} AND status = 'rendering'`;
    const bytes = Buffer.from(result.bytes);
    const hash = createHash('sha256').update(bytes).digest('hex');
    await storage.write(key, bytes, 'application/pdf');
    const requester = row.requested_by_user_id;
    const ok = await sql.begin(async (tx) => {
      const [file] = await tx<{ id: string }[]>`
        INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                           moderation_status)
        VALUES (${requester}, 'project_export', ${key}, 'application/pdf', ${bytes.byteLength},
                'clean', true, 'approved')
        RETURNING id`;
      const [done] = await tx<{ id: string }[]>`
        UPDATE project_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                                   content_hash = ${hash}, page_count = ${result.pageCount},
                                   byte_size = ${bytes.byteLength}, updated_at = now()
         WHERE id = ${row.id} AND status = 'rendering' RETURNING id`;
      if (!done) {
        await tx`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
        return false;
      }
      await emitMemberNotice(
        tx,
        {
          userId: requester,
          copy: ntf40HandoverPackReady(record.title, record.project_id),
          entity: { type: 'project', id: record.project_id },
          dedupeKey: ntf40DedupeKey(row.id),
        },
        { email: deps.emailNotices ?? false, sms: deps.smsTemplates ?? null },
      );
      return true;
    });
    if (!ok) {
      await storage.remove(key);
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    const gone = err instanceof ProjectGone;
    // A PDF written before a failed transaction has no files row: remove it (best effort).
    await storage.remove(key).catch(() => undefined);
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', final: opts.final || gone },
      'handover pack failed',
    );
    if (!gone && !opts.final) {
      await sql`
        UPDATE project_exports SET status = 'queued', stage = 'queued', updated_at = now()
         WHERE id = ${row.id} AND status = 'rendering'`;
      throw err;
    }
    await sql`
      UPDATE project_exports SET status = 'failed', stage = 'failed',
                                 error_code = ${gone ? 'project_gone' : 'render'}, updated_at = now()
       WHERE id = ${row.id} AND status = 'rendering'`;
    if (gone) return 'failed';
    throw err;
  }
}

/**
 * The stuck-row sweep (maintenance queue): an export left queued or rendering longer than `minutes`
 * (a lost job, a crashed worker) is marked failed with `stuck`, so the one-active rule lets the job ask
 * again. Ready packs and their files are never touched: the pack is kept while the job exists.
 */
export async function runProjectExportSweep(
  deps: { sql: Sql },
  minutes: number,
): Promise<{ stuck: number }> {
  const rows = await deps.sql<{ id: string }[]>`
    UPDATE project_exports SET status = 'failed', stage = 'failed', error_code = 'stuck', updated_at = now()
     WHERE status IN ('queued', 'rendering')
       AND updated_at < now() - make_interval(mins => ${minutes})
    RETURNING id`;
  return { stuck: rows.length };
}
