import type { RedesignExportKind } from '@tatva/contracts';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { renderBeforeAfterPng, renderRedesignPng, type PngResult } from '../exports/redesign-png';
import { aiXmp } from '../media/ai-tag';

/**
 * J-41 redesign export (EC-011a; D-EC-11A01 to D-EC-11A06), modelled step by step on J-39
 * (`plan-sheets.ts`) and J-25 (`board-export.ts`). One job per `redesign_exports` row on the
 * `exports` queue:
 *
 * 1. claims the row (`queued` to `preparing`, stage `reading_image`);
 * 2. reads only the asked version, joined to its project owned by the requester, with its image
 *    (and, for before and after, the person's photo); a version, project or image gone since the
 *    request fails with `design_gone`;
 * 3. sets stage `adding_mark` and draws the PNG with the "Made with Tatva AI" mark burned in and the AI
 *    manifest (XMP) written, as every stored AI image has (MB-8 T11);
 * 4. sets stage `writing_file`, stores the PNG at `exports/redesigns/<id>.png` as a private
 *    `redesign_export` file owned by the requester, drawn from the version's image
 *    (`source_file_id`), and marks the row ready, unless it was cancelled meanwhile.
 *
 * Logs carry the export id and the error name only, never titles or notes. The sweep removes every
 * export file and row older than the sweep age, whatever its state (D-EC-11A05).
 */
export const REDESIGN_EXPORT_SWEEP_JOB = 'j41-redesign-export-sweep';

/** Largest source image read (an uploaded photo is at most 15 MiB; AI images are far smaller). */
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

interface ExportRow {
  id: string;
  version_id: string;
  requested_by_user_id: string;
  kind: RedesignExportKind;
}

interface SourceRow {
  file_id: string;
  after_key: string | null;
  before_key: string | null;
  made_with_ai: boolean;
  run_id: string | null;
  provider: string | null;
  model_id: string | null;
}

export interface RedesignExportDeps {
  sql: Sql;
  storage: Storage;
  log?: { warn: (obj: object, msg: string) => void };
  /** Tests stop the export (as a `DELETE` would) after the image is drawn. */
  afterRender?: () => Promise<void>;
}

/** Thrown when the version, its project or its image no longer exists. */
class DesignGone extends Error {
  constructor() {
    super('design gone');
    this.name = 'DesignGone';
  }
}

export async function runRedesignExport(
  deps: RedesignExportDeps,
  exportId: string,
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE redesign_exports SET status = 'preparing', stage = 'reading_image', updated_at = now()
     WHERE id = ${exportId} AND status = 'queued'
    RETURNING id, version_id, requested_by_user_id, kind`;
  if (!row) return 'skipped';
  const stillPreparing = async () => {
    const [s] = await sql<
      { status: string }[]
    >`SELECT status FROM redesign_exports WHERE id = ${row.id}`;
    return s?.status === 'preparing';
  };
  try {
    const [src] = await sql<SourceRow[]>`
      SELECT v.file_id, fa.storage_key AS after_key, fb.storage_key AS before_key, v.made_with_ai,
             v.run_id, r.provider, r.model_id
        FROM redesign_versions v
        JOIN design_projects p ON p.id = v.project_id AND p.deleted_at IS NULL
                              AND p.owner_user_id = ${row.requested_by_user_id}
        LEFT JOIN files fa ON fa.id = v.file_id AND fa.deleted_at IS NULL
        LEFT JOIN files fb ON fb.id = v.original_file_id AND fb.deleted_at IS NULL
        LEFT JOIN ai_runs r ON r.id = v.run_id
       WHERE v.id = ${row.version_id}`;
    if (!src || !src.after_key || !src.made_with_ai) throw new DesignGone();
    if (row.kind === 'before_after' && !src.before_key) throw new DesignGone();
    const after = await storage.read(src.after_key, MAX_SOURCE_BYTES);
    const before =
      row.kind === 'before_after' ? await storage.read(src.before_key!, MAX_SOURCE_BYTES) : null;
    if (!(await stillPreparing())) return 'skipped';

    await sql`UPDATE redesign_exports SET stage = 'adding_mark', updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    const xmp = aiXmp({
      runId: src.run_id ?? 'unknown',
      model: src.model_id ?? 'unknown',
      provider: src.provider ?? 'unknown',
    });
    const png: PngResult = before
      ? await renderBeforeAfterPng(before, after, xmp)
      : await renderRedesignPng(after, xmp);
    await deps.afterRender?.();
    if (!(await stillPreparing())) return 'skipped';

    await sql`UPDATE redesign_exports SET stage = 'writing_file', updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    // Drawn only from the member's own design and photo, so stored as approved (as J-25 and J-39).
    const key = `exports/redesigns/${row.id}.png`;
    await storage.write(key, png.bytes, 'image/png');
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, sniffed_mime, size_bytes, width, height,
                         scan_status, exif_stripped, moderation_status, derivation, source_file_id)
      VALUES (${row.requested_by_user_id}, 'redesign_export', ${key}, 'image/png', 'image/png',
              ${png.bytes.byteLength}, ${png.width}, ${png.height}, 'clean', true, 'approved',
              'redesign_export', ${src.file_id})
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE redesign_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                                  width = ${png.width}, height = ${png.height},
                                  byte_size = ${png.bytes.byteLength}, output_level = 1, updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing' RETURNING id`;
    if (!ok) {
      // Cancelled while writing: nothing is kept.
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    const reason = err instanceof DesignGone ? 'design_gone' : 'render';
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', reason },
      'redesign export failed',
    );
    await sql`
      UPDATE redesign_exports SET status = 'failed', stage = 'failed', failure_reason = ${reason},
                                  updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}

/** J-41 sweep: removes export files and rows past their age, whatever their state (D-EC-11A05). */
export async function runRedesignExportSweep(
  deps: { sql: Sql; storage: Storage },
  sweepAfterMinutes: number,
): Promise<{ removed: number }> {
  const old = await deps.sql<{ id: string; file_id: string | null; storage_key: string | null }[]>`
    SELECT e.id, e.file_id, f.storage_key FROM redesign_exports e LEFT JOIN files f ON f.id = e.file_id
     WHERE e.created_at < now() - make_interval(mins => ${sweepAfterMinutes})`;
  for (const e of old) {
    if (e.storage_key) await deps.storage.remove(e.storage_key);
    if (e.file_id)
      await deps.sql`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${e.file_id}`;
    await deps.sql`DELETE FROM redesign_exports WHERE id = ${e.id}`;
  }
  return { removed: old.length };
}
