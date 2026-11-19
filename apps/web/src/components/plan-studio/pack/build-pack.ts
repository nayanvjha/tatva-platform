import type { PlanStatusStep } from '@tatva/contracts';
import { levelsByElevation, planDxf, planSvg } from '@tatva/design';
import { safeFileName, STEP_LABEL } from '../format';
import { fillCopy, PACK_COPY } from './copy';
import { packReadme, README_NAME, type ReadmeFloor } from './readme';
import { packDate, packDay, packSummary, type PackSummary, type SummaryInput } from './summary';
import { summaryPdf, type SummaryFonts } from './summary-pdf';
import { zipStore, type ZipEntry } from './zip';

/**
 * BF-160 item 3: the "pack for my architect", one ZIP made in the browser. Pure apart from the PDF
 * writer: it takes the plan and the optional extras and never reads the DOM, so BF-140's share
 * pack can reuse it. The picture (PNG) maker and the server sheets are passed in by the caller;
 * without them the pack has no pictures or sheets and says so in its read-me.
 *
 * Files (with `<name>` from `safeFileName(plan.name)`): `00-READ-ME-FIRST.txt`,
 * `<name>-summary.pdf`, `drawings/<name>-<floor>.svg` and `.png` for every floor with walls,
 * `cad/<name>-<floor>.dxf` for every floor, `project/<name>.tatva-plan.json` and, when added,
 * `sheets/<name>-drawing-sheets.pdf`. The ZIP is `<name>-for-architect-<YYYY-MM-DD>.zip`.
 */

export interface ArchitectPackInput extends Omit<SummaryInput, 'date' | 'today'> {
  status: PlanStatusStep;
  /** The moment the pack is made: the date in the summary, read-me, file name and ZIP entries. */
  when: Date;
  /** SVG to PNG bytes (a browser canvas); null or absent: no pictures. */
  rasterize?: ((svg: string) => Promise<Uint8Array | null>) | null;
  fonts?: SummaryFonts | null;
  /**
   * The server drawing sheets (DS-063), when the person is signed in with sheets on and asked for
   * them: resolves to the PDF, or null when they could not be made or were removed.
   */
  sheets?: (() => Promise<Uint8Array | null>) | null;
  /** The progress in words ("Adding drawings for Ground floor"). */
  onProgress?: (text: string) => void;
}

export interface ArchitectPack {
  name: string;
  bytes: Uint8Array;
  /** The paths in the ZIP, in order. */
  files: string[];
  levelCount: number;
  hasSheets: boolean;
  /** What was left out, in plain words (also in the read-me). */
  notes: string[];
}

/** File-name parts for the floors, made unique: `ground-floor`, `first-floor`, `terrace`. */
export function floorParts(names: readonly string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const base = safeFileName(n).toLowerCase() || 'floor';
    let part = base;
    for (let i = 2; used.has(part); i++) part = `${base}-${i}`;
    used.add(part);
    return part;
  });
}

export const packFileName = (planName: string, when: Date) =>
  `${safeFileName(planName)}-for-architect-${packDay(when)}.zip`;

/** How long the embedded fonts may take before the summary falls back to Helvetica (estimate). */
export const SUMMARY_FONT_TIMEOUT_MS = 20_000;

/**
 * The summary with the Plex fonts, or with the standard font when embedding them fails or hangs
 * (fontkit can fail inside a timer, which would otherwise leave the pack waiting for ever).
 */
async function summaryWithFallback(summary: PackSummary, fonts: SummaryFonts | null) {
  if (!fonts) return summaryPdf(summary, null);
  try {
    return await Promise.race([
      summaryPdf(summary, fonts),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('fonts')), SUMMARY_FONT_TIMEOUT_MS),
      ),
    ]);
  } catch {
    return summaryPdf(summary, null);
  }
}

export async function buildArchitectPack(input: ArchitectPackInput): Promise<ArchitectPack> {
  const { plan, status, when } = input;
  const say = input.onProgress ?? (() => undefined);
  const name = safeFileName(plan.name);
  const date = packDate(when);
  const notes: string[] = [];

  say(PACK_COPY['progress.summary']);
  const summary = packSummary({ ...input, date, today: packDay(when) });
  const pdf = await summaryWithFallback(summary, input.fonts ?? null);
  const summaryPath = `${name}-summary.pdf`;

  const levels = levelsByElevation(plan);
  const parts = floorParts(levels.map((l) => l.name));
  const label = STEP_LABEL[status];
  const drawings: ZipEntry[] = [];
  const floors: ReadmeFloor[] = [];
  let pictures = Boolean(input.rasterize);
  levels.forEach((l) => floors.push({ name: l.name, hasWalls: false, cad: true }));
  for (const [i, level] of levels.entries()) {
    const ids = new Set(plan.nodes.filter((n) => n.level_id === level.id).map((n) => n.id));
    const hasWalls = plan.walls.some((w) => ids.has(w.a));
    floors[i]!.hasWalls = hasWalls;
    if (!hasWalls) continue;
    say(fillCopy(PACK_COPY['progress.drawings'], { floor: level.name }));
    const svg = planSvg(plan, { title: true, status: label, levelId: level.id });
    const base = `drawings/${name}-${parts[i]}`;
    drawings.push({ path: `${base}.svg`, data: svg });
    if (input.rasterize) {
      const png = await input.rasterize(svg).catch(() => null);
      if (png) drawings.push({ path: `${base}.png`, data: png });
      else pictures = false;
    }
  }
  if (input.rasterize && !pictures)
    notes.push('Some pictures could not be made in this browser. The drawings are complete.');

  say(PACK_COPY['progress.cad']);
  const cad: ZipEntry[] = [];
  for (const [i, level] of levels.entries()) {
    try {
      cad.push({
        path: `cad/${name}-${parts[i]}.dxf`,
        data: planDxf(plan, level.id, { status: label }),
      });
    } catch {
      floors[i]!.cad = false;
      notes.push(fillCopy(PACK_COPY['pack.cad_failed'], { floor: level.name }));
    }
  }

  const projectPath = `project/${name}.tatva-plan.json`;
  const project: ZipEntry = { path: projectPath, data: JSON.stringify(plan, null, 2) };

  let sheets: ZipEntry | null = null;
  if (input.sheets) {
    say(PACK_COPY['progress.sheets']);
    const bytes = await input.sheets().catch(() => null);
    if (bytes) sheets = { path: `sheets/${name}-drawing-sheets.pdf`, data: bytes };
    else notes.push(PACK_COPY['pack.sheets_missing']);
  }

  say(PACK_COPY['progress.packing']);
  const readme = packReadme({
    planName: plan.name,
    date,
    summaryPath,
    projectPath,
    sheetsPath: sheets?.path ?? null,
    floors,
    notes,
    pictures,
  });
  const entries: ZipEntry[] = [
    { path: README_NAME, data: readme },
    { path: summaryPath, data: pdf.bytes },
    ...drawings,
    ...cad,
    project,
    ...(sheets ? [sheets] : []),
  ];
  return {
    name: packFileName(plan.name, when),
    bytes: zipStore(entries, when),
    files: entries.map((e) => e.path),
    levelCount: levels.length,
    hasSheets: sheets !== null,
    notes,
  };
}
