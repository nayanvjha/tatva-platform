import type { PlanLevel, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  elevationOf,
  elevationWallIds,
  planBounds,
  RCP_NO_LIGHTING,
  RCP_TITLE,
  rcpOf,
  sectionOf,
  storedDimensionLines,
  storedDimensionPoints,
  levelView,
  withPoints,
  type Bounds,
  type ElevationDrawing,
  type PlanAnalysis,
  type Point,
  type RcpDrawing,
  type SectionDrawing,
} from '@tatva/design';
import { PDFDocument } from 'pdf-lib';
import {
  chooseScaleIn,
  clip,
  drawingAreaOf,
  drawLevel,
  drawScaleBar,
  drawSchedules,
  embedSheetFonts,
  FRAME_MARGIN_MM,
  geometry,
  northArrow,
  northInfo,
  paginateSchedules,
  PlanSheetsStopped,
  polyPath,
  printable,
  PT_PER_MM,
  scaleLabel,
  scheduleTables,
  Sheet,
  SHEET_COLOURS,
  SHEET_DISCLAIMER,
  SHEET_NOT_PRICES,
  SHEET_PROVENANCE_KEY,
  SHEET_REPLACED_NOTE,
  sheetLevels,
  type Geometry,
  type PlanSheetFonts,
  type PlanSheetsHooks,
  type ScheduleBlock,
  type ScheduleTable,
  type StandardScale,
} from './plan-sheets-pdf';

/**
 * Scenario 2 W2.10: the combined A3 drawing set. Pure, like `renderPlanSheets`: the job hands in
 * the saved scene (upgraded to `plan-2`), the words for the title blocks and the parts asked for;
 * this returns one A3 landscape PDF, drawn as vectors only, with the same frame, fonts, line weights
 * and colours as the plan sheets.
 *
 * Sheets and numbers: A-001 cover (project, sheet index, the one revision table, the output level
 * and approval stamps); A-101 on, floor plans (one per level); A-201 on, elevations (one sheet per
 * room, its walls together at one scale); A-301 on, sections (one per section line); A-401 on,
 * reflected ceiling plans (one per level, mirrored as seen from below); A-501 on, schedules (doors,
 * windows, furniture, materials and the W2.08 finish schedule). A part with nothing to draw is left
 * out and the index says why (AC-03). Every sheet's title block shows the sheet number, revision,
 * plan version, scale ("1:n at A3"), date, output level and approval state (AC-02); drawing sheets
 * carry a scale bar. The approval state reads as the client's state ("Awaiting approval"), never as
 * Tatva approving.
 */

export interface A3SetInclude {
  plans: boolean;
  elevations: boolean;
  sections: boolean;
  rcp: boolean;
  schedules: boolean;
}

export interface A3SetSpec {
  scene: PlanScene;
  planId: string;
  planName: string;
  /** `home_projects.name`, or null when the plan is not in a project. */
  projectName: string | null;
  version: number;
  /** "Rule checked". */
  statusLabel: string;
  /** "Level 2: Measured layout". */
  outputLevelLabel: string;
  /** The W1.09 revision letter, or null when the set is not tied to an issue. */
  revision: string | null;
  /** "For client approval", or null without an issue. */
  purposeLabel: string | null;
  /** "Awaiting approval", "Approved by Asha Rao (homeowner), 30 Nov 2026", "Not issued". */
  approvalLine: string;
  /** The revision table rows: revision, date, purpose, plan version, approval. */
  revisions: string[][];
  /** "12 Nov 2026". */
  date: string;
  include: A3SetInclude;
  /** The ceiling plans were asked for but are switched off (the API dropped them). */
  rcpOff?: boolean;
}

export type A3SheetKind = 'cover' | 'plan' | 'elevation' | 'section' | 'rcp' | 'schedules';

/** One sheet as drawn, for tests (the fonts are subset, so text is read from here). */
export interface A3DrawnSheet {
  number: string;
  kind: A3SheetKind;
  title: string;
  /** "1:50 at A3" on drawing sheets; null on the cover and schedules. */
  scale: string | null;
  /** The title block lines, in order. */
  title_block: string[];
  texts: string[];
}

export interface A3SetResult {
  bytes: Uint8Array;
  pageCount: number;
  drawn: A3DrawnSheet[];
  /** The sheet index as printed on the cover: number, title, scale. */
  index: { number: string; title: string; scale: string }[];
  /** Why a part is not in the set, as printed under the index. */
  omitted: string[];
  replacedCharacters: boolean;
}

/** Sheet number series: the cover, then one hundred per kind. */
export const A3_SERIES: Record<A3SheetKind, number> = {
  cover: 0,
  plan: 100,
  elevation: 200,
  section: 300,
  rcp: 400,
  schedules: 500,
};

/** "A-001" for the cover, "A-203" for the third elevation sheet. */
export const sheetNumber = (kind: A3SheetKind, i: number) =>
  `A-${String(A3_SERIES[kind] + i + 1).padStart(3, '0')}`;

export const A3_NOT_INCLUDED = (part: string) => `${part}: not included in this set.`;
export const A3_NO_SECTIONS =
  'Sections: no section lines are defined in this plan version, so no section sheet is printed.';
export const a3SectionEmpty = (name: string) =>
  `${name}: the line does not cut any wall, so it is not printed.`;
export const A3_NO_ELEVATIONS = 'Elevations: no closed room has a wall to draw.';
export const A3_NO_RCP = 'Reflected ceiling plans: no level has a closed room to draw.';
export const A3_RCP_OFF = 'Reflected ceiling plans are switched off, so none are printed.';
export const A3_NO_PLANS = 'Floor plans: this plan version has no level to draw.';

const { PAPER, ROOM, INK, WALL, SOFT, RULE, GOLD } = SHEET_COLOURS;
const PAPER_SIZE = 'A3' as const;
const mm = (v: number) => Math.round(v).toLocaleString('en-IN');

interface PlannedSheet {
  kind: A3SheetKind;
  number: string;
  title: string;
  scale: StandardScale | null;
  level?: PlanLevel;
  elevations?: ElevationDrawing[];
  grid?: ElevationGrid;
  section?: SectionDrawing;
  rcp?: RcpDrawing;
  blocks?: ScheduleBlock[];
  notes?: string[];
}

export interface ElevationGrid {
  cols: number;
  rows: number;
  scale: StandardScale;
}

/** Room left in each elevation cell, in points: the caption above, the dimensions below and beside. */
const CELL_CAPTION = 22;
const CELL_BELOW = 26;
const CELL_SIDE = 26;

/**
 * The grid (columns by rows) and the one scale at which every elevation of a room fits its cell;
 * the grid with the largest drawing wins (fewer columns on a tie). Unit-tested.
 */
export function elevationGrid(
  sizes: readonly { w: number; h: number }[],
  area: { w: number; h: number },
): ElevationGrid {
  let best: ElevationGrid | null = null;
  const n = Math.max(1, sizes.length);
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cell = {
      w: area.w / cols - CELL_SIDE * 2,
      h: area.h / rows - CELL_CAPTION - CELL_BELOW,
    };
    if (cell.w <= 0 || cell.h <= 0) continue;
    const scale = Math.max(...sizes.map((s) => chooseScaleIn(s.w, s.h, cell))) as StandardScale;
    if (!best || scale < best.scale) best = { cols, rows, scale };
  }
  return best ?? { cols: n, rows: 1, scale: 500 };
}

/** The frame of the plans and ceiling plans: the plan's bounds with room for dimensions. */
function planFrame(
  scene: PlanScene,
  levels: readonly PlanLevel[],
  analyses: ReadonlyMap<string, PlanAnalysis>,
): Bounds {
  return withPoints(
    planBounds(scene, FRAME_MARGIN_MM),
    levels.flatMap((l) =>
      storedDimensionPoints(
        storedDimensionLines(scene, levelView(scene, l.id), analyses.get(l.id)!, l.id),
      ),
    ),
    FRAME_MARGIN_MM / 2,
  );
}

/** The sheets of a set, in order, with the notes for the parts left out. Pure; unit-tested. */
export function planA3Set(spec: Pick<A3SetSpec, 'scene' | 'include' | 'rcpOff'>): {
  sheets: PlannedSheet[];
  omitted: string[];
  tables: ScheduleTable[];
  analyses: Map<string, PlanAnalysis>;
  frame: Bounds;
} {
  const { scene, include } = spec;
  const g = geometry(PAPER_SIZE, true);
  const levels = sheetLevels(scene, null);
  const analyses = new Map(levels.map((l) => [l.id, analysePlan(scene, l.id)] as const));
  const frame = planFrame(scene, levels, analyses);
  const planScale = chooseScaleIn(
    frame.maxX - frame.minX,
    frame.maxY - frame.minY,
    drawingAreaOf(g),
  );
  const sheets: PlannedSheet[] = [];
  const omitted: string[] = [];
  const add = (s: Omit<PlannedSheet, 'number'>) => {
    const i = sheets.filter((x) => x.kind === s.kind).length;
    sheets.push({ ...s, number: sheetNumber(s.kind, i) });
  };

  // Plans.
  if (!include.plans) omitted.push(A3_NOT_INCLUDED('Floor plans'));
  else if (!levels.length) omitted.push(A3_NO_PLANS);
  else
    for (const level of levels)
      add({ kind: 'plan', title: `${level.name} plan`, scale: planScale, level });

  // Elevations: one sheet per room, its walls at one scale.
  if (!include.elevations) omitted.push(A3_NOT_INCLUDED('Elevations'));
  else {
    const area = elevationArea(g);
    const byLevel = new Map(levels.map((l, i) => [l.id, i] as const));
    const rooms = [...scene.rooms].sort(
      (a, b) =>
        (byLevel.get(a.level_id) ?? 0) - (byLevel.get(b.level_id) ?? 0) ||
        a.id.localeCompare(b.id, 'en', { numeric: true }),
    );
    let any = false;
    for (const room of rooms) {
      const drawings = elevationWallIds(scene, room.id)
        .map((w) => elevationOf(scene, room.id, w))
        .filter((d): d is ElevationDrawing => !!d && d.width_mm > 0 && d.height_mm > 0);
      if (!drawings.length) continue;
      any = true;
      const grid = elevationGrid(
        drawings.map((d) => ({ w: d.width_mm, h: d.height_mm })),
        area,
      );
      add({
        kind: 'elevation',
        title: `${room.name} elevations`,
        scale: grid.scale,
        elevations: drawings,
        grid,
      });
    }
    if (!any) omitted.push(A3_NO_ELEVATIONS);
  }

  // Sections: one sheet per line that cuts a wall.
  if (!include.sections) omitted.push(A3_NOT_INCLUDED('Sections'));
  else {
    const lines = scene.section_lines ?? [];
    if (!lines.length) omitted.push(A3_NO_SECTIONS);
    for (const line of lines) {
      const d = sectionOf(scene, line.id);
      if (!d) continue;
      if ('empty' in d) {
        omitted.push(a3SectionEmpty(line.name));
        continue;
      }
      const z = sectionZ(d);
      add({
        kind: 'section',
        title: d.name,
        scale: chooseScaleIn(d.width_mm, z.max - z.min, sectionArea(g)),
        section: d,
      });
    }
  }

  // Reflected ceiling plans: one per level with a closed room, at the plans' scale.
  if (!include.rcp)
    omitted.push(spec.rcpOff ? A3_RCP_OFF : A3_NOT_INCLUDED('Reflected ceiling plans'));
  else {
    let any = false;
    for (const level of levels) {
      const d = rcpOf(scene, level.id, analyses.get(level.id));
      if (!d || !d.rooms.some((r) => r.closed)) continue;
      any = true;
      add({
        kind: 'rcp',
        title: `${level.name} reflected ceiling plan`,
        scale: planScale,
        level,
        rcp: d,
        notes: [RCP_NO_LIGHTING, ...d.notes],
      });
    }
    if (!any) omitted.push(A3_NO_RCP);
  }

  // Schedules, with the finish schedule (W2.08). The revision table is on the cover only.
  const tables = include.schedules
    ? scheduleTables(scene, levels, analyses, {
        doors: true,
        windows: true,
        furniture: true,
        materials: true,
        finishes: true,
      })
    : [];
  if (!include.schedules) omitted.push(A3_NOT_INCLUDED('Schedules'));
  else
    for (const blocks of paginateSchedules(tables, PAPER_SIZE, g))
      add({ kind: 'schedules', title: 'Schedules', scale: null, blocks });

  return { sheets, omitted, tables, analyses, frame };
}

/** The elevation area: the drawing area less the sheet heading and the scale bar band. */
function elevationArea(g: Geometry) {
  return { w: g.area.w, h: g.area.h - g.title * 2 - g.barBand };
}

function sectionArea(g: Geometry) {
  return { w: g.area.w - CELL_SIDE * 4, h: g.area.h - g.title * 2 - g.barBand - CELL_BELOW * 2 };
}

function sectionZ(d: SectionDrawing): { min: number; max: number } {
  const zs = [
    ...d.cuts.flatMap((c) => [c.z0, c.z1]),
    ...d.ceilings.map((c) => c.z),
    ...d.levels.flatMap((l) => [l.elevation_mm - l.slab_mm, l.elevation_mm + l.clear_mm]),
  ];
  return zs.length ? { min: Math.min(...zs), max: Math.max(...zs) } : { min: 0, max: 3_000 };
}

// ---------------------------------------------------------------------------------------------
// Drawing

interface SetHead {
  number: string;
  n: number;
  total: number;
  title: string;
  scale: StandardScale | null;
  notes?: string[];
}

/** The set frame: border, a title block with the set lines, and the notes strip. */
function setFrame(
  sheet: Sheet,
  spec: A3SetSpec,
  head: SetHead,
  northLine: string,
  replaced: boolean,
) {
  const { g, fonts } = sheet;
  sheet.rect(0, 0, g.w, g.h, { fill: PAPER });
  sheet.rect(g.margin, g.margin, g.w - 2 * g.margin, g.h - 2 * g.margin, {
    stroke: INK,
    width: 0.8,
  });
  const tx = g.w - g.margin - g.titleW;
  const ty = g.h - g.margin - g.titleH;
  sheet.rect(tx, ty, g.titleW, g.titleH, { stroke: INK, width: 0.8 });
  sheet.line({ x: tx, y: ty + 1.2 }, { x: tx + g.titleW, y: ty + 1.2 }, 2.4, GOLD);
  const lh = g.body * 1.42;
  const width = g.titleW - 16;
  let y = ty + g.title + 8;
  sheet.text(
    clip(spec.planName, fonts.spectral, g.title, width, fonts.chars),
    tx + 8,
    y,
    g.title,
    fonts.spectral,
  );
  y += lh + 3;
  const lines = titleBlockLines(spec, head, northLine);
  for (const l of lines) {
    sheet.text(clip(l, fonts.plex, g.body, width, fonts.chars), tx + 8, y, g.body, fonts.plex);
    y += lh;
  }
  sheet.text('Made in Tatva Plan Studio', tx + 8, y, g.body, fonts.plexMedium, SOFT);

  const nx = g.margin;
  const nw = g.w - 2 * g.margin - g.titleW;
  sheet.rect(nx, ty, nw, g.titleH, { stroke: INK, width: 0.8 });
  let ny = ty + g.body * 2.2;
  sheet.text('Notes', nx + 8, ny, g.body, fonts.plexMedium);
  ny += lh + 2;
  const notes = [
    SHEET_DISCLAIMER,
    SHEET_PROVENANCE_KEY,
    SHEET_NOT_PRICES,
    ...(head.notes ?? []),
    ...(replaced ? [SHEET_REPLACED_NOTE] : []),
  ];
  const room = Math.floor((g.titleH - g.body * 2.2 - lh - 2) / lh);
  const shown =
    notes.length > room
      ? [...notes.slice(0, room - 1), `${notes.length - room + 1} more notes on the drawing.`]
      : notes;
  for (const n of shown) {
    sheet.text(clip(n, fonts.plex, g.body, nw - 16, fonts.chars), nx + 8, ny, g.body, fonts.plex);
    ny += lh;
  }
  return [spec.planName, ...lines];
}

/** The title block lines below the plan name (AC-02). Exported for the unit test. */
export function titleBlockLines(
  spec: Pick<
    A3SetSpec,
    | 'projectName'
    | 'revision'
    | 'version'
    | 'date'
    | 'outputLevelLabel'
    | 'approvalLine'
    | 'statusLabel'
  >,
  head: Pick<SetHead, 'number' | 'n' | 'total' | 'title' | 'scale'>,
  northLine: string,
): string[] {
  return [
    `Project: ${spec.projectName ?? 'not in a project'}`,
    `Sheet ${head.number}, ${head.n} of ${head.total}: ${head.title}`,
    head.scale ? `Scale ${scaleLabel(head.scale, PAPER_SIZE)}` : 'Scale: not applicable',
    `Revision ${spec.revision ?? 'not issued'}, plan version ${spec.version}`,
    `Date: ${spec.date}`,
    `Output level: ${spec.outputLevelLabel}`,
    `Approval: ${spec.approvalLine}`,
    `Status: ${spec.statusLabel}. Lengths in mm. ${northLine}.`,
  ];
}

function heading(sheet: Sheet, text: string) {
  const { g, fonts } = sheet;
  sheet.text(
    clip(text, fonts.spectral, g.title, g.area.w, fonts.chars),
    g.area.x,
    g.area.y + g.title * 1.2,
    g.title,
    fonts.spectral,
  );
}

function drawCover(
  sheet: Sheet,
  spec: A3SetSpec,
  index: { number: string; title: string; scale: string }[],
  omitted: string[],
) {
  const { g, fonts } = sheet;
  const x0 = g.area.x;
  let y = g.area.y + g.title * 1.6;
  sheet.text('Drawing set', x0, y, g.title * 1.4, fonts.spectral);
  y += g.title * 1.1;
  const lh = g.body * 1.5;
  const info = [
    `Project: ${spec.projectName ?? 'not in a project'}`,
    `Plan: ${spec.planName}, version ${spec.version}`,
    spec.revision
      ? `Revision ${spec.revision}${spec.purposeLabel ? `, ${spec.purposeLabel}` : ''}`
      : 'Revision: not issued (no drawing issue chosen)',
    `Date: ${spec.date}`,
  ];
  const leftW = g.area.w * 0.58;
  for (const l of info) {
    y += lh;
    sheet.text(clip(l, fonts.plex, g.body, leftW, fonts.chars), x0, y, g.body, fonts.plex);
  }

  // Sheet index (left): number, title, scale; two columns of rows when long.
  y += lh * 1.6;
  sheet.text('Sheet index', x0, y, g.body * 1.2, fonts.plexMedium);
  const rowsTop = y + g.body * 0.8;
  const bottom = g.area.y + g.area.h;
  const noteLines = omitted.length;
  const avail = bottom - rowsTop - (noteLines + 1) * lh;
  let row = g.body * 1.7;
  const perCol = Math.max(1, Math.floor(avail / row) - 1);
  const cols = index.length > perCol ? 2 : 1;
  if (cols === 2 && index.length > perCol * 2)
    row = Math.max(g.small * 1.3, avail / (Math.ceil(index.length / 2) + 1));
  const per = cols === 2 ? Math.ceil(index.length / 2) : index.length;
  const colW = leftW / cols - (cols === 2 ? 8 : 0);
  let maxY = rowsTop;
  for (let c = 0; c < cols; c++) {
    const cx = x0 + c * (leftW / cols);
    let ry = rowsTop + row * 0.75;
    sheet.text('Sheet', cx + 2, ry, g.small, fonts.plexMedium, SOFT);
    sheet.text('Title', cx + 2 + colW * 0.18, ry, g.small, fonts.plexMedium, SOFT);
    sheet.text('Scale', cx + 2 + colW * 0.72, ry, g.small, fonts.plexMedium, SOFT);
    sheet.line({ x: cx, y: ry + row * 0.3 }, { x: cx + colW, y: ry + row * 0.3 }, 0.5, INK);
    for (const e of index.slice(c * per, (c + 1) * per)) {
      ry += row;
      sheet.text(e.number, cx + 2, ry, g.body, fonts.plexMedium);
      sheet.text(
        clip(e.title, fonts.plex, g.body, colW * 0.52, fonts.chars),
        cx + 2 + colW * 0.18,
        ry,
        g.body,
        fonts.plex,
      );
      sheet.text(e.scale, cx + 2 + colW * 0.72, ry, g.body, fonts.plex);
      sheet.line({ x: cx, y: ry + row * 0.3 }, { x: cx + colW, y: ry + row * 0.3 }, 0.3, RULE);
    }
    maxY = Math.max(maxY, ry);
  }
  let ny = maxY + lh * 1.2;
  for (const o of omitted) {
    sheet.text(clip(o, fonts.plex, g.body, leftW, fonts.chars), x0, ny, g.body, fonts.plex, SOFT);
    ny += lh;
  }

  // Right: the one revision table, then the stamps.
  const rx = x0 + leftW + 24;
  const rw = g.area.x + g.area.w - rx;
  let ry = g.area.y + g.title * 1.6 + g.title * 1.1 + lh;
  sheet.text('Revision table', rx, ry, g.body * 1.2, fonts.plexMedium);
  const heads = [
    { head: 'Rev', w: 0.1 },
    { head: 'Date', w: 0.22 },
    { head: 'Purpose', w: 0.3 },
    { head: 'Version', w: 0.14 },
    { head: 'Approval', w: 0.24 },
  ];
  const rrow = g.body * 1.7;
  ry += rrow;
  let cx = rx;
  for (const h of heads) {
    sheet.text(h.head, cx + 2, ry, g.small, fonts.plexMedium, SOFT);
    cx += h.w * rw;
  }
  sheet.line({ x: rx, y: ry + rrow * 0.3 }, { x: rx + rw, y: ry + rrow * 0.3 }, 0.5, INK);
  const maxRows = 12;
  const rows = spec.revisions.slice(-maxRows);
  if (!rows.length) {
    ry += rrow;
    sheet.text('No drawing issues yet.', rx + 2, ry, g.body, fonts.plex);
  }
  for (const r of rows) {
    ry += rrow;
    cx = rx;
    r.forEach((cell, i) => {
      const w = heads[i]?.w ?? 0.1;
      sheet.text(
        clip(cell, fonts.plex, g.body, w * rw - 4, fonts.chars),
        cx + 2,
        ry,
        g.body,
        fonts.plex,
      );
      cx += w * rw;
    });
    sheet.line({ x: rx, y: ry + rrow * 0.3 }, { x: rx + rw, y: ry + rrow * 0.3 }, 0.3, RULE);
  }
  if (spec.revisions.length > maxRows)
    sheet.text(
      `The ${spec.revisions.length - maxRows} earliest issues are not listed.`,
      rx + 2,
      (ry += rrow),
      g.small,
      fonts.plex,
      SOFT,
    );

  // Stamps: output level and approval, as boxes.
  const stamp = (label: string, value: string, top: number) => {
    const h = g.body * 4.2;
    sheet.rect(rx, top, rw, h, { stroke: INK, width: 0.8 });
    sheet.text(label, rx + 8, top + g.body * 1.6, g.small, fonts.plexMedium, SOFT);
    sheet.text(
      clip(value, fonts.plexMedium, g.body * 1.15, rw - 16, fonts.chars),
      rx + 8,
      top + g.body * 3.3,
      g.body * 1.15,
      fonts.plexMedium,
    );
    return top + h + 10;
  };
  let sy = ry + rrow * 1.5;
  sy = stamp('Output level', spec.outputLevelLabel, sy);
  stamp('Approval state', spec.approvalLine, sy);
}

function drawElevations(sheet: Sheet, ds: ElevationDrawing[], grid: ElevationGrid) {
  const { g, fonts } = sheet;
  const area = elevationArea(g);
  const top = g.area.y + g.title * 2;
  const k = PT_PER_MM / grid.scale;
  const cw = area.w / grid.cols;
  const ch = area.h / grid.rows;
  ds.forEach((d, i) => {
    const cx = g.area.x + (i % grid.cols) * cw;
    const cy = top + Math.floor(i / grid.cols) * ch;
    const w = d.width_mm * k;
    const h = d.height_mm * k;
    const x0 = cx + (cw - w) / 2;
    const yb = cy + CELL_CAPTION + (ch - CELL_CAPTION - CELL_BELOW - h) / 2 + h;
    const X = (x: number) => x0 + x * k;
    const Z = (z: number) => yb - z * k;
    const caption = `Wall ${i + 1} of ${ds.length}${d.finish ? `, finish: ${d.finish}` : ''}`;
    sheet.text(
      clip(caption, fonts.plexMedium, g.body, cw - 8, fonts.chars),
      cx + 4,
      cy + g.body * 1.3,
      g.body,
      fonts.plexMedium,
    );
    // The wall face and the floor line.
    sheet.rect(x0, yb - h, w, h, { fill: PAPER, stroke: INK, width: 0.8 });
    sheet.line({ x: x0 - 6, y: yb }, { x: x0 + w + 6, y: yb }, 1.4, WALL);
    for (const o of d.openings) {
      const ow = (o.x1 - o.x0) * k;
      const oh = (o.head - o.sill) * k;
      sheet.rect(X(o.x0), Z(o.head), ow, oh, { fill: ROOM, stroke: INK, width: 0.5 });
      if (o.kind === 'window')
        sheet.line(
          { x: X(o.x0), y: Z((o.sill + o.head) / 2) },
          { x: X(o.x1), y: Z((o.sill + o.head) / 2) },
          0.3,
          SOFT,
        );
      const label = o.kind === 'door' ? 'Door' : o.kind === 'window' ? 'Window' : 'Opening';
      if (fonts.plex.widthOfTextAtSize(label, g.small) < ow - 2 && oh > g.small * 2)
        sheet.text(
          label,
          X((o.x0 + o.x1) / 2),
          Z(o.head) + g.small * 1.4,
          g.small,
          fonts.plex,
          SOFT,
          { align: 'centre' },
        );
    }
    for (const f of d.furniture) {
      const fw = (f.x1 - f.x0) * k;
      const fh = (f.z1 - f.z0) * k;
      sheet.rect(X(f.x0), Z(f.z1), fw, fh, { fill: PAPER, stroke: RULE, width: 0.5 });
      if (fh > g.small * 1.6 && fw > 12) {
        const t = clip(f.label, fonts.plex, g.small, fw - 4, fonts.chars);
        sheet.text(t, X((f.x0 + f.x1) / 2), Z(f.z1) + g.small * 1.3, g.small, fonts.plex, INK, {
          align: 'centre',
        });
      }
    }
    // Overall width below, clear height beside.
    const dy = yb + g.small * 2.2;
    sheet.line({ x: x0, y: dy - g.small * 0.9 }, { x: x0 + w, y: dy - g.small * 0.9 }, 0.4, SOFT);
    sheet.text(mm(d.width_mm), x0 + w / 2, dy + g.small * 0.4, g.small, fonts.plex, INK, {
      align: 'centre',
    });
    const dx = x0 + w + g.small * 1.2;
    sheet.line({ x: dx, y: yb - h }, { x: dx, y: yb }, 0.4, SOFT);
    sheet.text(mm(d.height_mm), dx + g.small * 1.1, yb - h / 2, g.small, fonts.plex, INK, {
      align: 'centre',
      rotate: 90,
    });
  });
  return k;
}

function drawSection(sheet: Sheet, d: SectionDrawing, s: StandardScale) {
  const { g, fonts } = sheet;
  const area = sectionArea(g);
  const k = PT_PER_MM / s;
  const z = sectionZ(d);
  const w = d.width_mm * k;
  const h = (z.max - z.min) * k;
  const x0 = g.area.x + CELL_SIDE * 2 + (area.w - w) / 2;
  const top = g.area.y + g.title * 2 + CELL_BELOW;
  const yb = top + (area.h - h) / 2 + h;
  const X = (x: number) => x0 + x * k;
  const Z = (v: number) => yb - (v - z.min) * k;
  for (const l of d.levels) {
    sheet.line(
      { x: x0 - 12, y: Z(l.elevation_mm) },
      { x: x0 + w + 12, y: Z(l.elevation_mm) },
      0.4,
      SOFT,
      [4, 3],
    );
    sheet.text(
      clip(
        `${l.name}, FFL ${l.elevation_mm >= 0 ? '+' : ''}${mm(l.elevation_mm)}`,
        fonts.plex,
        g.small,
        CELL_SIDE * 2 + 60,
        fonts.chars,
      ),
      x0 - 14,
      Z(l.elevation_mm) - 3,
      g.small,
      fonts.plex,
      SOFT,
      { align: 'right' },
    );
  }
  for (const c of d.cuts) {
    sheet.rect(X(c.x0), Z(c.z1), (c.x1 - c.x0) * k, (c.z1 - c.z0) * k, { fill: WALL });
    for (const gap of c.gaps)
      sheet.rect(X(c.x0), Z(gap.z1), (c.x1 - c.x0) * k, (gap.z1 - gap.z0) * k, {
        fill: PAPER,
        stroke: INK,
        width: 0.3,
      });
  }
  for (const c of d.ceilings) {
    if (!c.closed) continue;
    sheet.line({ x: X(c.x0), y: Z(c.z) }, { x: X(c.x1), y: Z(c.z) }, 0.7, INK);
    const span = (c.x1 - c.x0) * k;
    const label = `${c.room}, CH ${mm(c.clear_mm)}`;
    const t = clip(label, fonts.plex, g.small, span - 6, fonts.chars);
    if (span > 30)
      sheet.text(t, X((c.x0 + c.x1) / 2), Z(c.z) + g.small * 1.5, g.small, fonts.plex, INK, {
        align: 'centre',
      });
  }
  for (const st of d.stairs) {
    sheet.line({ x: X(st.x0), y: Z(st.z0) }, { x: X(st.x1), y: Z(st.z1) }, 0.8, INK);
    sheet.text(
      `${st.risers} risers`,
      X((st.x0 + st.x1) / 2),
      Z((st.z0 + st.z1) / 2) - 4,
      g.small,
      fonts.plex,
      SOFT,
      { align: 'centre' },
    );
  }
  const dy = yb + g.small * 2.4;
  sheet.line({ x: x0, y: dy - g.small }, { x: x0 + w, y: dy - g.small }, 0.4, SOFT);
  sheet.text(mm(d.width_mm), x0 + w / 2, dy + g.small * 0.3, g.small, fonts.plex, INK, {
    align: 'centre',
  });
  return k;
}

function drawRcp(sheet: Sheet, d: RcpDrawing, frame: Bounds, s: StandardScale) {
  const { g, fonts } = sheet;
  const k = PT_PER_MM / s;
  const area = drawingAreaOf(g);
  const top = g.area.y + g.title * 2;
  const ox = g.area.x + (area.w - (frame.maxX - frame.minX) * k) / 2;
  const oy = top + (area.h - (frame.maxY - frame.minY) * k) / 2;
  // Mirrored left to right within the plan frame: read as seen from below (W2.07).
  const T = (p: Point): Point => ({
    x: ox + (frame.maxX - p.x) * k,
    y: oy + (p.y - frame.minY) * k,
  });
  for (const r of d.rooms) {
    if (!r.closed) continue;
    const ring = [polyPath(r.outline.map(T)), ...r.holes.map((h) => polyPath(h.map(T)))].join(' ');
    sheet.path(ring, { fill: PAPER, stroke: INK, width: 0.8 });
    for (const f of r.features)
      sheet.path(polyPath(f.outline.map(T)), {
        stroke: GOLD,
        width: 0.6,
        dash: f.kind === 'cove' ? [6, 3] : [2, 2],
      });
  }
  for (const r of d.rooms) {
    if (!r.closed) continue;
    const at = T(r.label_at);
    const tags = [
      `CH ${mm(r.height_mm)}`,
      ...(r.finish ? [r.finish] : []),
      ...r.features.map(
        (f) =>
          `${f.kind === 'cove' ? 'Cove' : 'Drop'} ${mm(f.offset_mm)} in, ${mm(f.depth_mm)} deep`,
      ),
    ];
    const xs = r.outline.map((p) => T(p).x);
    const roomW = Math.max(...xs) - Math.min(...xs) - 6;
    sheet.text(
      clip(r.name, fonts.plexMedium, g.small, roomW, fonts.chars),
      at.x,
      at.y - g.small * 0.6,
      g.small,
      fonts.plexMedium,
      INK,
      { align: 'centre' },
    );
    tags.forEach((t, i) =>
      sheet.text(
        clip(t, fonts.plex, g.small, roomW, fonts.chars),
        at.x,
        at.y + g.small * (0.8 + i * 1.25),
        g.small,
        fonts.plex,
        SOFT,
        { align: 'centre' },
      ),
    );
  }
  return k;
}

/** Renders the set. Calls `onSheet` after each page; returning false stops (nothing returned). */
export async function renderA3Set(
  spec: A3SetSpec,
  fontBytes: PlanSheetFonts,
  hooks: PlanSheetsHooks = {},
): Promise<A3SetResult> {
  const planned = planA3Set(spec);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${spec.planName}, drawing set`);
  pdf.setSubject(
    `Plan ${spec.planId}, version ${spec.version}, revision ${spec.revision ?? 'not issued'}`,
  );
  pdf.setKeywords([
    `plan:${spec.planId}`,
    `version:${spec.version}`,
    `revision:${spec.revision ?? 'none'}`,
  ]);
  pdf.setCreator('Tatva');
  pdf.setProducer('Tatva');
  const fonts = await embedSheetFonts(pdf, fontBytes);
  const g = geometry(PAPER_SIZE, true);
  const north = northInfo(spec.scene);
  const total = planned.sheets.length + 1;
  const index = [
    { number: sheetNumber('cover', 0), title: 'Cover, sheet index and revisions', scale: '-' },
    ...planned.sheets.map((s) => ({
      number: s.number,
      title: s.title,
      scale: s.scale ? scaleLabel(s.scale, PAPER_SIZE) : '-',
    })),
  ];
  const planTexts = [
    spec.planName,
    spec.projectName ?? '',
    ...spec.scene.levels.map((l) => l.name),
    ...spec.scene.rooms.map((r) => r.name),
    ...spec.scene.furniture.map((f) => f.item.label),
    ...(spec.scene.section_lines ?? []).map((l) => l.name),
    ...planned.tables.flatMap((t) => t.rows.flat()),
    ...spec.revisions.flat(),
  ];
  const replaced = planTexts.some((t) => printable(t, fonts.chars) !== t.replace(/[\n\t]/g, ' '));

  await hooks.onTotal?.(total);
  const drawn: A3DrawnSheet[] = [];
  let n = 0;
  const page = async (
    head: Omit<SetHead, 'n' | 'total'>,
    kind: A3SheetKind,
    draw: (sheet: Sheet) => void,
  ) => {
    const sheet = new Sheet(pdf.addPage([g.w, g.h]), g, fonts);
    const block = setFrame(sheet, spec, { ...head, n: n + 1, total }, north.line, replaced);
    draw(sheet);
    drawn.push({
      number: head.number,
      kind,
      title: head.title,
      scale: head.scale ? scaleLabel(head.scale, PAPER_SIZE) : null,
      title_block: block.map((l) => printable(l, fonts.chars)),
      texts: sheet.texts,
    });
    n += 1;
    if (hooks.onSheet && !(await hooks.onSheet(n, total))) throw new PlanSheetsStopped();
  };

  await page(
    { number: sheetNumber('cover', 0), title: 'Cover, sheet index and revisions', scale: null },
    'cover',
    (sheet) => drawCover(sheet, spec, index, planned.omitted),
  );
  for (const s of planned.sheets) {
    await page(
      { number: s.number, title: s.title, scale: s.scale, notes: s.notes },
      s.kind,
      (sheet) => {
        // The schedules print their own "Schedules" heading.
        if (s.kind !== 'schedules') heading(sheet, s.title);
        if (s.kind === 'plan' && s.level) {
          const k = drawLevel(
            sheet,
            spec.scene,
            s.level,
            planned.analyses.get(s.level.id)!,
            planned.frame,
            s.scale!,
          );
          drawScaleBar(sheet, s.scale!, k);
          if (north.bearing !== null) northArrow(sheet, north.bearing);
        } else if (s.kind === 'elevation' && s.elevations && s.grid) {
          drawScaleBar(sheet, s.scale!, drawElevations(sheet, s.elevations, s.grid));
        } else if (s.kind === 'section' && s.section) {
          drawScaleBar(sheet, s.scale!, drawSection(sheet, s.section, s.scale!));
        } else if (s.kind === 'rcp' && s.rcp) {
          const k = drawRcp(sheet, s.rcp, planned.frame, s.scale!);
          drawScaleBar(sheet, s.scale!, k);
          sheet.text(
            RCP_TITLE,
            g.area.x,
            g.area.y + g.title * 1.2 + g.small * 1.5,
            g.small,
            fonts.plex,
            SOFT,
          );
        } else if (s.kind === 'schedules' && s.blocks) {
          drawSchedules(sheet, planned.tables, s.blocks);
        }
      },
    );
  }
  const bytes = await pdf.save();
  return {
    bytes,
    pageCount: pdf.getPageCount(),
    drawn,
    index,
    omitted: planned.omitted,
    replacedCharacters: replaced,
  };
}
