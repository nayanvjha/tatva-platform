import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { cleanCanvas, shortPersonName, type CanvasDoc, type Placement } from '@tatva/core';
import { blockedBetweenSql, imagePublicSql } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import sharp from 'sharp';
import { renderBoardPdf, type PdfFonts, type PdfItem, type PdfResult } from '../exports/board-pdf';

/**
 * J-25 board PDF export (A4 phase 11.5; D-A4-12, D-A4-13, D-A4-30). One job per export row on
 * the `exports` queue: loads the canvas and the board's items with the same visibility rules as
 * B-02, crops and resizes each image with sharp, renders the PDF, stores it as a private
 * `board_export` file and marks the row ready (or failed with a closed reason). The sweep removes
 * every export file and row older than `features.board_export.sweep_after_minutes`, so no PDF is
 * kept in Tatva whether or not the phone fetched it.
 */
export const BOARD_EXPORT_SWEEP_JOB = 'j25-board-export-sweep';

/** Print size: two image pixels per page point (about 144 dpi), capped for memory. */
const PX_PER_PT = 2;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const require_ = createRequire(__filename);
function fontFile(pkg: string, rel: string): Uint8Array {
  return readFileSync(join(dirname(require_.resolve(`${pkg}/package.json`)), rel));
}

let fontsCache: PdfFonts | null = null;
export function loadFonts(): PdfFonts {
  fontsCache ??= {
    spectral: fontFile('@expo-google-fonts/spectral', '500Medium/Spectral_500Medium.ttf'),
    plex: fontFile('@expo-google-fonts/ibm-plex-sans', '400Regular/IBMPlexSans_400Regular.ttf'),
    plexMedium: fontFile('@expo-google-fonts/ibm-plex-sans', '500Medium/IBMPlexSans_500Medium.ttf'),
  };
  return fontsCache;
}

interface ExportRow {
  id: string;
  board_id: string;
  requested_by_user_id: string;
  status: string;
  options: { include_sources?: boolean; include_notes?: boolean };
}

interface ItemRow {
  id: string;
  kind: string;
  note_text: string | null;
  swatch: { hex: string; name: string } | null;
  title: string | null;
  available: boolean;
  pro_name: string | null;
  pro_slug: string | null;
  image_key: string | null;
}

/** "5 Oct 2026" in India time. */
export function pdfDate(at: Date): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
    .format(at)
    .replace(/\./g, '');
}

export interface ExportDeps {
  sql: Sql;
  storage: Storage;
  webOrigin: string;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
  /** Tests read the renderer's record of what it drew. */
  onRendered?: (result: PdfResult) => void;
}

export async function runBoardExport(
  deps: ExportDeps,
  exportId: string,
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE board_exports SET status = 'preparing', updated_at = now()
     WHERE id = ${exportId} AND status = 'queued'
    RETURNING id, board_id, requested_by_user_id, status, options`;
  if (!row) return 'skipped';
  try {
    const [board] = await sql<{ name: string; owner_name: string | null; owner_user_id: string }[]>`
      SELECT b.name, u.name AS owner_name, b.owner_user_id
        FROM boards b JOIN users u ON u.id = b.owner_user_id
       WHERE b.id = ${row.board_id} AND b.deleted_at IS NULL`;
    if (!board) throw new Error('board gone');
    const [canvas] = await sql<
      {
        orientation: CanvasDoc['orientation'];
        background: CanvasDoc['background'];
        placements: Placement[];
      }[]
    >`
      SELECT orientation, background, placements FROM board_canvases WHERE board_id = ${row.board_id}`;
    // The same source rule as B-02 for the owner: the P8 public image rule and no block either
    // way (D-A4-47: work from a professional who is no longer listed reads as unavailable).
    const visible = `(${imagePublicSql('pi', 'f', 'pp', 'pr', 'u')} AND NOT ${blockedBetweenSql('u.id', '$2')})`;
    // T2-3b: an AI picture (`ai_design`) is the owner's own private file, read straight from
    // storage: available while its run is live, its file is not deleted and the file is the board
    // owner's (the export is the owner's only, and its PDF is a private file of theirs).
    // D-ARD-20: an export takes only an AI picture moderation has approved; one still being
    // checked, or held, is left blank.
    const aiLive = `(ar.id IS NOT NULL AND ar.deleted_at IS NULL AND af.id IS NOT NULL
                     AND af.deleted_at IS NULL AND af.owner_user_id = $2
                     AND af.moderation_status = 'approved')`;
    const items = (await sql.unsafe(
      `SELECT i.id, i.kind::text AS kind, i.note_text, i.swatch,
              coalesce(i.snapshot->>'title', pp.title) AS title,
              CASE WHEN i.kind = 'idea' THEN (pi.id IS NOT NULL AND ${visible})
                   WHEN i.kind = 'ai_design' THEN ${aiLive}
                   ELSE true END AS available,
              pr.display_name AS pro_name, pr.slug AS pro_slug,
              CASE WHEN i.kind = 'ai_design' THEN
                     CASE WHEN ${aiLive} THEN coalesce(af.variants->>'display', af.storage_key) END
                   ELSE coalesce(f.variants->>'crop_display', f.variants->>'display') END AS image_key
         FROM board_items i
         LEFT JOIN portfolio_images pi ON pi.id = i.portfolio_image_id
         LEFT JOIN files f ON f.id = pi.file_id
         LEFT JOIN portfolio_projects pp ON pp.id = pi.project_id
         LEFT JOIN professionals pr ON pr.id = pp.professional_id
         LEFT JOIN users u ON u.id = pr.user_id
         LEFT JOIN ai_run_outputs ao ON ao.id = i.ai_run_output_id AND i.kind = 'ai_design'
         LEFT JOIN ai_runs ar ON ar.id = ao.run_id
         LEFT JOIN files af ON af.id = ao.file_id
        WHERE i.board_id = $1`,
      [row.board_id, board.owner_user_id],
    )) as unknown as ItemRow[];
    const byId = new Map(items.map((i) => [i.id, i]));
    const doc = cleanCanvas(
      canvas ?? { orientation: 'landscape', background: 'ivory', placements: [] },
      new Set(byId.keys()),
    ).doc;
    const pdfItems = new Map<string, PdfItem>(
      items.map((i) => [
        i.id,
        {
          id: i.id,
          kind: i.kind,
          available: i.available,
          title: i.title ?? '',
          professional:
            i.available && i.pro_name && i.pro_slug ? { name: i.pro_name, slug: i.pro_slug } : null,
          professionalListed: i.available,
          noteText: i.note_text,
          swatch: i.swatch,
        },
      ]),
    );
    const withImages = doc.placements.filter(
      (p) => p.kind === 'item' && byId.get(p.item_id)?.available && byId.get(p.item_id)?.image_key,
    );
    await sql`UPDATE board_exports SET progress_total = ${withImages.length}, updated_at = now() WHERE id = ${row.id}`;
    const images = new Map<string, Uint8Array>();
    let done = 0;
    for (const p of withImages) {
      if (p.kind !== 'item') continue;
      const key = byId.get(p.item_id)!.image_key!;
      try {
        const bytes = await deps.storage.read(key, MAX_IMAGE_BYTES);
        images.set(p.id, await cropForPlacement(bytes, p));
      } catch {
        // A missing image is left blank; the phone warned before export (prompt 62.2).
      }
      done += 1;
      await sql`UPDATE board_exports SET progress_done = ${done}, updated_at = now() WHERE id = ${row.id}`;
      const [still] = await sql<
        { status: string }[]
      >`SELECT status FROM board_exports WHERE id = ${row.id}`;
      if (still?.status !== 'preparing') return 'skipped';
    }
    const result = await renderBoardPdf(
      {
        boardName: board.name,
        ownerShort: shortPersonName(board.owner_name) ?? '',
        date: pdfDate((deps.now ?? (() => new Date()))()),
        doc,
        items: pdfItems,
        images,
        includeSources: row.options.include_sources !== false,
        includeNotes: row.options.include_notes !== false,
        webOrigin: deps.webOrigin,
      },
      loadFonts(),
    );
    deps.onRendered?.(result);
    // D-A4-49: the PDF is drawn only from approved, public content, the owner's own notes and
    // (T2-3b) the owner's own AI pictures; it is private to the owner, so it is stored as approved (0127 would also allow not_applicable for board_export; approved is kept).
    const key = `exports/${row.id}.pdf`;
    await storage.write(key, Buffer.from(result.bytes), 'application/pdf');
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status, derivation)
      VALUES (${row.requested_by_user_id}, 'board_export', ${key}, 'application/pdf', ${result.bytes.byteLength},
              'clean', true, 'approved', 'board_export')
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE board_exports SET status = 'ready', file_id = ${file!.id}, page_count = ${result.pageCount},
                               byte_size = ${result.bytes.byteLength}, output_level = 1, updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing' RETURNING id`;
    if (!ok) {
      // Cancelled while rendering: nothing is kept.
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    // The reason only, never the board name or note text.
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error' },
      'board export failed',
    );
    await sql`
      UPDATE board_exports SET status = 'failed', failure_reason = 'render', updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}

/** The visible part of the image at print size, as JPEG (crop insets are fractions, D-A4-22). */
export async function cropForPlacement(
  bytes: Buffer,
  p: Extract<Placement, { kind: 'item' }>,
): Promise<Uint8Array> {
  const img = sharp(bytes, { failOn: 'none' }).rotate();
  const meta = await img.metadata();
  const w = meta.width ?? 1;
  const h = meta.height ?? 1;
  const c = p.crop ?? { t: 0, r: 0, b: 0, l: 0 };
  const left = Math.round(c.l * w);
  const top = Math.round(c.t * h);
  const width = Math.max(1, Math.round(w * (1 - c.l - c.r)));
  const height = Math.max(1, Math.round(h * (1 - c.t - c.b)));
  const out = await img
    .extract({ left, top, width: Math.min(width, w - left), height: Math.min(height, h - top) })
    .resize({
      width: Math.max(1, Math.min(2400, Math.round(p.w * PX_PER_PT))),
      height: Math.max(1, Math.min(2400, Math.round(p.h * PX_PER_PT))),
      fit: 'cover',
    })
    .jpeg({ quality: 80, mozjpeg: true })
    .toBuffer();
  return new Uint8Array(out);
}

/** J-25 sweep: removes export files and rows past their age (D-A4-13). */
export async function runBoardExportSweep(
  deps: { sql: Sql; storage: Storage },
  sweepAfterMinutes: number,
): Promise<{ removed: number }> {
  const old = await deps.sql<{ id: string; file_id: string | null; storage_key: string | null }[]>`
    SELECT e.id, e.file_id, f.storage_key FROM board_exports e LEFT JOIN files f ON f.id = e.file_id
     WHERE e.created_at < now() - make_interval(mins => ${sweepAfterMinutes})`;
  for (const e of old) {
    if (e.storage_key) await deps.storage.remove(e.storage_key);
    if (e.file_id)
      await deps.sql`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${e.file_id}`;
    await deps.sql`DELETE FROM board_exports WHERE id = ${e.id}`;
  }
  return { removed: old.length };
}
