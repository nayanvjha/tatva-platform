import type { CanvasElement } from '@tatva/contracts';
import type { Storage } from '@tatva/storage';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import type { Sql } from 'postgres';
import sharp from 'sharp';
import { canvasSvg, exportPages, missingPageSvg, textRuns } from '../exports/canvas-render';
import { loadFonts } from './board-export';

/**
 * G-15 canvas export (09_CANVAS section 12) on the `canvas-export` queue (concurrency 1). Claims the
 * row (`queued` to `preparing`), loads the live elements, reads each picture's tagged display copy
 * (never an AI master), draws every page as SVG, rasterises it with sharp and writes PNG, JPG or a
 * PDF (one page per frame, or one page for the board or the selection). PNG and JPG of several frames
 * stack the frames top to bottom. Checks for `cancelled` between pages. Stores a private
 * `canvas_export` file and, when asked and the canvas is in a project, adds it to the project's
 * assets (kind `file`, source `canvas`). Failures name a closed reason, never the canvas's content.
 */
export interface CanvasExportDeps {
  sql: Sql;
  storage: Storage;
  log?: { warn: (o: object, m: string) => void };
}
type Outcome = 'ready' | 'failed' | 'skipped';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const GAP = 24;

interface Row {
  id: string;
  document_id: string;
  requested_by: string;
  format: 'png' | 'jpg' | 'pdf';
  scope:
    | { kind: 'board' }
    | { kind: 'frames' | 'selection'; ids: string[]; save_to_project?: boolean }
    | { kind: 'board'; save_to_project?: boolean };
  scale: 1 | 2;
  /** 0100 (W2.01): A4 or A3, portrait or landscape; null: each page at its frame's size. */
  paper: 'A4-portrait' | 'A4-landscape' | 'A3-portrait' | 'A3-landscape' | null;
}

/** Paper in PDF points (ISO 216): A4 595.28 x 841.89, A3 841.89 x 1190.55. */
const PAPER: Record<string, [number, number]> = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
};
export function paperSize(paper: NonNullable<Row['paper']>): [number, number] {
  const [size, orient] = paper.split('-') as ['A4' | 'A3', 'portrait' | 'landscape'];
  const [w, h] = PAPER[size]!;
  return orient === 'landscape' ? [h, w] : [w, h];
}

export class CanvasExportError extends Error {
  constructor(readonly code: 'too_large' | 'file_too_large' | 'render' | 'empty') {
    super(code);
    this.name = 'CanvasExportError';
  }
}

async function stage(sql: Sql, id: string, s: string, progress: number): Promise<boolean> {
  const [r] = await sql<{ id: string }[]>`
    UPDATE canvas_exports SET stage = ${s}, progress = ${Math.max(0, Math.min(100, Math.round(progress)))},
           status = CASE WHEN status = 'preparing' AND ${s} <> 'preparing' THEN 'rendering' ELSE status END
     WHERE id = ${id} AND status IN ('preparing', 'rendering') RETURNING id`;
  return !!r;
}

/** Pictures as data URIs at the size they are drawn (display copy; AI pictures keep their mark). */
async function loadImages(
  deps: CanvasExportDeps,
  els: readonly CanvasElement[],
  scale: number,
): Promise<Map<string, string | null>> {
  const want = new Map<string, number>();
  for (const e of els) {
    const fid = typeof e.props.file_id === 'string' ? e.props.file_id : null;
    if (fid) want.set(fid, Math.max(want.get(fid) ?? 0, Math.max(e.w, e.h) * scale));
  }
  const out = new Map<string, string | null>();
  if (!want.size) return out;
  const rows = await deps.sql<
    {
      id: string;
      variants: Record<string, string> | null;
      storage_key: string;
      purpose: string;
      deleted: boolean;
    }[]
  >`
    SELECT id, variants, storage_key, purpose::text AS purpose, deleted_at IS NOT NULL AS deleted FROM files
     WHERE id IN ${deps.sql([...want.keys()])}`;
  for (const f of rows) {
    // The display rung of an AI picture is the tagged copy (J-30); an untagged master is never read.
    const key = f.variants?.display ?? (f.purpose === 'ai_master' ? null : f.storage_key);
    if (f.deleted || !key || f.purpose === 'ai_master') {
      out.set(f.id, null);
      continue;
    }
    try {
      const bytes = await deps.storage.read(key, MAX_IMAGE_BYTES);
      const long = Math.max(16, Math.min(4000, Math.round(want.get(f.id)!)));
      const jpg = await sharp(bytes, { failOn: 'none' })
        .rotate()
        .resize({ width: long, height: long, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82 })
        .toBuffer();
      out.set(f.id, `data:image/jpeg;base64,${jpg.toString('base64')}`);
    } catch {
      out.set(f.id, null);
    }
  }
  for (const k of want.keys()) if (!out.has(k)) out.set(k, null);
  return out;
}

/**
 * Hidden layers are left out (`AND NOT hidden`); what sat inside a hidden group or frame is left out
 * too. A live row whose parent is not in the list can only be under a hidden one (a delete removes
 * the whole subtree), so those rows are dropped until none remain.
 */
export function shownOnly(els: CanvasElement[]): CanvasElement[] {
  let out = els;
  for (;;) {
    const ids = new Set(out.map((e) => e.id));
    const next = out.filter((e) => !e.parent_id || ids.has(e.parent_id));
    if (next.length === out.length) return out;
    out = next;
  }
}

export async function runCanvasExport(
  deps: CanvasExportDeps,
  exportId: string,
  maxPixels = 40_000_000,
): Promise<Outcome> {
  const { sql, storage } = deps;
  const [row] = await sql<Row[]>`
    UPDATE canvas_exports SET status = 'preparing', stage = 'preparing', progress = 0
     WHERE id = ${exportId} AND status = 'queued'
     RETURNING id, document_id, requested_by, format, scope, scale, paper`;
  if (!row) return 'skipped';
  try {
    const els = shownOnly(
      (
        await sql<(Omit<CanvasElement, 'z'> & { z: string })[]>`
          SELECT id, type, parent_id, z, x, y, w, h, rotation, props, locked, version, file_id FROM canvas_elements
           WHERE document_id = ${row.document_id} AND deleted_at IS NULL AND NOT hidden`
      ).map((e) => ({ ...e, z: Number(e.z), rotation: Number(e.rotation) })),
    );
    if (!els.length) throw new CanvasExportError('empty');
    const scope =
      row.scope.kind === 'board'
        ? { kind: 'board' as const }
        : { kind: row.scope.kind, ids: row.scope.ids };
    const pages = exportPages(els, scope);
    for (const p of pages)
      if (p.rect.w * p.rect.h * row.scale * row.scale > maxPixels)
        throw new CanvasExportError('too_large');
    if (!(await stage(sql, row.id, 'pictures', 10))) return 'skipped';
    const images = await loadImages(deps, els, row.scale);
    const rasters: { png: Buffer; w: number; h: number }[] = [];
    for (const [i, p] of pages.entries()) {
      if (!(await stage(sql, row.id, 'drawing', 20 + (60 * i) / pages.length))) return 'skipped';
      // W2.01: a PDF writes the words as text, so its picture layer leaves them out.
      const svg = p.missing
        ? missingPageSvg(p.rect, row.scale)
        : canvasSvg(els, p.rect, {
            scale: row.scale,
            images,
            ...(p.only ? { only: p.only } : {}),
            noText: row.format === 'pdf',
          });
      const png = await sharp(Buffer.from(svg), { limitInputPixels: maxPixels + 1, density: 72 })
        .png()
        .toBuffer();
      rasters.push({
        png,
        w: Math.round(p.rect.w * row.scale),
        h: Math.round(p.rect.h * row.scale),
      });
    }
    if (!(await stage(sql, row.id, 'writing', 85))) return 'skipped';
    let bytes: Buffer;
    let mime: string;
    if (row.format === 'pdf') {
      const pdf = await PDFDocument.create();
      pdf.setTitle('Canvas export');
      pdf.setProducer('Tatva');
      pdf.registerFontkit(fontkit);
      const font = await pdf.embedFont(loadFonts().plex, { subset: true });
      for (const [i, r] of rasters.entries()) {
        const img = await pdf.embedPng(r.png);
        const rect = pages[i]!.rect;
        // One page point per canvas unit, or the content fitted (centred) to the chosen paper.
        const [pw, ph] = row.paper ? paperSize(row.paper) : [rect.w, rect.h];
        const k = Math.min(pw / rect.w, ph / rect.h);
        const ox = (pw - rect.w * k) / 2;
        const oy = (ph - rect.h * k) / 2;
        const page = pdf.addPage([pw, ph]);
        page.drawImage(img, { x: ox, y: oy, width: rect.w * k, height: rect.h * k });
        // W2.01 (AC-09): the words as selectable text, where the picture would have drawn them.
        if (!pages[i]!.missing)
          for (const t of textRuns(els, rect, pages[i]!.only)) {
            const size = t.size * k;
            const width = font.widthOfTextAtSize(t.text, size);
            const x =
              ox +
              (t.x - rect.x) * k -
              (t.align === 'end' ? width : t.align === 'middle' ? width / 2 : 0);
            const y = ph - (oy + (t.y - rect.y) * k);
            page.drawText(t.text, { x, y, size, font, color: rgb(0.13, 0.12, 0.1) });
          }
      }
      bytes = Buffer.from(await pdf.save());
      mime = 'application/pdf';
    } else {
      let one = rasters[0]!.png;
      if (rasters.length > 1) {
        const W = Math.max(...rasters.map((r) => r.w));
        const H = rasters.reduce((n, r) => n + r.h, 0) + GAP * (rasters.length - 1);
        if (W * H > maxPixels) throw new CanvasExportError('too_large');
        let top = 0;
        const layers = rasters.map((r) => {
          const l = { input: r.png, top, left: 0 };
          top += r.h + GAP;
          return l;
        });
        one = await sharp({
          create: { width: W, height: H, channels: 3, background: { r: 255, g: 255, b: 255 } },
        })
          .composite(layers)
          .png()
          .toBuffer();
      }
      bytes =
        row.format === 'jpg'
          ? await sharp(one)
              .flatten({ background: { r: 255, g: 255, b: 255 } })
              .jpeg({ quality: 88, mozjpeg: true })
              .toBuffer()
          : one;
      mime = row.format === 'jpg' ? 'image/jpeg' : 'image/png';
    }
    if (bytes.byteLength > MAX_IMAGE_BYTES * 4) throw new CanvasExportError('file_too_large');
    const key = `exports/canvas/${row.id}.${row.format}`;
    await storage.write(key, bytes, mime);
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped, moderation_status)
      VALUES (${row.requested_by}, 'canvas_export', ${key}, ${mime}, ${bytes.byteLength}, 'clean', true, 'approved')
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE canvas_exports SET status = 'ready', stage = NULL, progress = 100, file_id = ${file!.id},
             page_count = ${row.format === 'pdf' ? rasters.length : 1}, output_level = 1,
             finished_at = now()
       WHERE id = ${row.id} AND status IN ('preparing', 'rendering') RETURNING id`;
    if (!ok) {
      // Cancelled while writing: nothing is kept.
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
      return 'skipped';
    }
    if ('save_to_project' in row.scope && row.scope.save_to_project) {
      await sql`
        INSERT INTO project_assets (project_id, kind, file_id, title, source_kind, provenance, added_by)
        SELECT d.project_id, 'file', ${file!.id}, left('Export of ' || d.title, 120), 'canvas',
               ${JSON.stringify({ kind: 'canvas_export', export_id: row.id, document_id: row.document_id, format: row.format })}::jsonb, ${row.requested_by}
          FROM canvas_documents d WHERE d.id = ${row.document_id} AND d.project_id IS NOT NULL`;
    }
    return 'ready';
  } catch (err) {
    const code = err instanceof CanvasExportError ? err.code : 'render';
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', code },
      'canvas export failed',
    );
    await markFailed(sql, row.id, code);
    return 'failed';
  }
}

/** The queue's `failed` handler and the job's own catch both end here: the row says why, closed words. */
export async function markFailed(sql: Sql, exportId: string, code: string): Promise<void> {
  await sql`
    UPDATE canvas_exports SET status = 'failed', stage = NULL, error_code = ${code.slice(0, 64)}, finished_at = now()
     WHERE id = ${exportId} AND status IN ('queued', 'preparing', 'rendering')`;
}

/**
 * The sweep (on `maintenance`): export files older than `sweep_after_minutes` are removed unless the
 * member saved them to a project (a live project asset keeps the file); rows older than a day go.
 */
export async function runCanvasExportSweep(
  deps: { sql: Sql; storage: Storage },
  sweepAfterMinutes: number,
): Promise<{ removed: number }> {
  const old = await deps.sql<{ id: string; file_id: string; storage_key: string }[]>`
    SELECT e.id, e.file_id, f.storage_key FROM canvas_exports e JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
     WHERE e.finished_at < now() - make_interval(mins => ${sweepAfterMinutes})
       AND NOT EXISTS (SELECT 1 FROM project_assets a WHERE a.file_id = e.file_id AND a.deleted_at IS NULL)`;
  for (const e of old) {
    await deps.storage.remove(e.storage_key);
    await deps.sql`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${e.file_id}`;
  }
  await deps.sql`
    DELETE FROM canvas_exports WHERE finished_at < now() - interval '1 day'
       AND (file_id IS NULL OR NOT EXISTS (SELECT 1 FROM project_assets a WHERE a.file_id = canvas_exports.file_id AND a.deleted_at IS NULL))`;
  return { removed: old.length };
}
