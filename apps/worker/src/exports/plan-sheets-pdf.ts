import fontkit from '@pdf-lib/fontkit';
import type { PlanLevel, PlanScene, PlanSource } from '@tatva/contracts';
import {
  analysePlan,
  columnPolygon,
  finishSchedule,
  interiorPoint,
  levelsByElevation,
  levelView,
  levelVoids,
  outerExtentsOf,
  planBounds,
  planMaterial,
  planNorth,
  pointAt,
  pointInPolygon,
  stairGeometry,
  stateOfSource,
  storedDimensionLines,
  storedDimensionPoints,
  WALL_TYPES,
  wallBands,
  withPoints,
  type Bounds,
  type PlanAnalysis,
  type Point,
} from '@tatva/design';
import { tokens } from '@tatva/tokens';
import { degrees, PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';

/**
 * DS-063 drawing sheets (J-39; D-DS-250 to D-DS-256). Pure: the job hands in the saved plan
 * (already upgraded to `plan-2`), the server-computed status label, the paper, the date, the plan
 * name and the schedules asked for, plus the fonts; this returns the PDF. It reads no storage, no
 * database and no clock. Everything is drawn as vectors with pdf-lib from engine geometry (the
 * same `wallBands`, `analysePlan`, `stairGeometry` and `levelVoids` the DXF writer of DS-062
 * uses, in the same level order and the same whole-plan frame), never as a raster.
 *
 * Sheets (D-DS-250): ISO 216 A4 (842 by 595 pt) or A3 (1191 by 842 pt), landscape. Each sheet has a
 * drawing area, a title block at the bottom right and a notes strip beside it. One plan sheet per
 * level at one standard scale for the whole set (the largest of 1:20 to 1:500 at which the plan
 * fits), with a scale bar; then door, window, furniture and material schedules, continued over
 * sheets. The north arrow is drawn only from `planNorth` (a person-set north, or the person-set
 * facing by D-DS-015), never guessed (D-DS-251). The notes and the disclaimer are on every sheet and
 * cannot be switched off.
 *
 * Look (prompt section 7): Spectral 500 for titles, IBM Plex Sans 400 and 500 for the rest (the J-25
 * fonts). Token keys used: `chalk-1` paper, `chalk-2` room floors, `ink-1` lines and text, `ink-2`
 * solid walls, `ink-3` secondary text and dimension lines, `n2` furniture and schedule rules, and
 * `brand` (Tatva's bronze, the nearest token to antique gold; there is no gold token) only for the
 * rule at the top of the title block.
 */

export type SheetPaper = 'A4' | 'A3';

export interface PlanSheetsSpec {
  /** The saved version's scene, upgraded to `plan-2`. */
  scene: PlanScene;
  /** The plan title on the record (`home_plans.title`). */
  planName: string;
  /** The server-computed status step label, e.g. "Rule checked". */
  statusLabel: string;
  /** W1.01: the output level words, e.g. "Level 2: Measured layout". Absent: not printed. */
  outputLevelLabel?: string;
  /**
   * Scenario 2 W1.09: a formal drawing issue. Its line goes in the Notes strip of every sheet, the
   * revision table is a schedule, and an approval stamp line is added on a stamped copy only.
   */
  issue?: {
    /** "Revision B, For client approval, plan version 14. Checks at issue: 0 errors, 2 warnings." */
    line: string;
    /** Rows: revision, date, purpose, plan version, note, approval state. */
    revisions: string[][];
    /** "Approved by Asha Rao (homeowner), 30 Nov 2026, scope design, wording design-v1." */
    stamp?: string;
  };
  /** "12 Nov 2026" (`pdfDate`). */
  date: string;
  paper: SheetPaper;
  /** Level ids to draw; null or absent: every level. Drawn lowest first. */
  levelIds?: readonly string[] | null;
  schedules: {
    doors: boolean;
    windows: boolean;
    furniture: boolean;
    materials: boolean;
    /** Scenario 2 W2.08: the finish schedule with areas (off when absent). */
    finishes?: boolean;
  };
  /** Optional precomputed analyses per level (computed here when absent). */
  analyses?: ReadonlyMap<string, PlanAnalysis>;
}

export interface PlanSheetFonts {
  spectral: Uint8Array;
  plex: Uint8Array;
  plexMedium: Uint8Array;
}

/** What one sheet holds, for tests (the embedded fonts are subset, so text is read from here). */
export interface DrawnSheet {
  kind: 'plan' | 'schedules';
  level_id: string | null;
  /** "1:100 at A3" on plan sheets; null on schedules. */
  scale: string | null;
  north_arrow: boolean;
  texts: string[];
}

export interface PlanSheetsResult {
  bytes: Uint8Array;
  pageCount: number;
  drawn: DrawnSheet[];
  /** True when a character could not be printed in the fonts and was replaced with "?". */
  replacedCharacters: boolean;
}

export interface PlanSheetsHooks {
  /** Called once with the number of sheets before the first is drawn. */
  onTotal?: (total: number) => void | Promise<void>;
  /** Called after each sheet; return false to stop (the render then throws `PlanSheetsStopped`). */
  onSheet?: (done: number, total: number) => boolean | Promise<boolean>;
}

/** Thrown when `onSheet` asks to stop (a cancelled export): nothing is returned or stored. */
export class PlanSheetsStopped extends Error {
  constructor() {
    super('stopped');
    this.name = 'PlanSheetsStopped';
  }
}

// ---------------------------------------------------------------------------------------------
// Fixed texts (D-DS-255): printed on every sheet.

export const SHEET_DISCLAIMER =
  'Concept drawing: not for construction until professionally reviewed and site verified.';
export const SHEET_PROVENANCE_KEY = 'est. means estimated, not measured.';
export const SHEET_NOT_PRICES = 'Quantities and sizes are from the plan; they are not prices.';
export const SHEET_REPLACED_NOTE =
  'Some characters cannot be printed in this font and show as "?".';
export const NORTH_NOT_SET = 'North not set';
export const DEMO_FURNITURE_SOURCE = 'Tatva demo template, not a product';

// ---------------------------------------------------------------------------------------------
// Paper and scale (D-DS-250)

/** ISO 216 sizes in points, landscape. */
export const SHEET_SIZE: Record<SheetPaper, readonly [number, number]> = {
  A4: [842, 595],
  A3: [1191, 842],
};

/** Standard scales, largest drawing first. */
export const STANDARD_SCALES = [20, 25, 50, 75, 100, 200, 500] as const;
export type StandardScale = (typeof STANDARD_SCALES)[number];

export const PT_PER_MM = 72 / 25.4;
/** Room around the walls for the overall dimensions and labels, in plan millimetres. */
export const FRAME_MARGIN_MM = 1_500;

export interface Geometry {
  w: number;
  h: number;
  margin: number;
  titleW: number;
  titleH: number;
  body: number;
  small: number;
  title: number;
  /** The drawing area in top-down points. */
  area: { x: number; y: number; w: number; h: number };
  /** The band under the plan for the scale bar. */
  barBand: number;
}

/**
 * The sheet layout. `set`: the W2.10 combined set, whose title block also holds the sheet number,
 * project, revision, output level and approval, so it is wider and taller (plain sheets unchanged).
 */
export function geometry(paper: SheetPaper, set = false): Geometry {
  const [w, h] = SHEET_SIZE[paper];
  const a3 = paper === 'A3';
  const margin = a3 ? 28 : 20;
  const titleW = set ? (a3 ? 420 : 320) : a3 ? 330 : 250;
  const titleH = set ? (a3 ? 172 : 140) : a3 ? 156 : 124;
  const pad = 10;
  return {
    w,
    h,
    margin,
    titleW,
    titleH,
    body: a3 ? 9 : 7,
    small: a3 ? 7.5 : 6,
    title: a3 ? 15 : 12,
    area: {
      x: margin + pad,
      y: margin + pad,
      w: w - 2 * margin - 2 * pad,
      h: h - 2 * margin - titleH - 2 * pad,
    },
    barBand: a3 ? 34 : 28,
  };
}

/** The plan's drawing area on a plan sheet (the area less the scale bar band and the heading). */
export function planDrawingArea(paper: SheetPaper): { w: number; h: number } {
  return drawingAreaOf(geometry(paper));
}

/** The drawing area of a sheet layout less the scale bar band and the heading. */
export function drawingAreaOf(g: Geometry): { w: number; h: number } {
  return { w: g.area.w, h: g.area.h - g.barBand - g.title * 2 };
}

/** The largest standard scale at which `widthMm` by `depthMm` fits an area in points (W2.10). */
export function chooseScaleIn(
  widthMm: number,
  depthMm: number,
  area: { w: number; h: number },
): StandardScale {
  for (const s of STANDARD_SCALES) {
    const k = PT_PER_MM / s;
    if (widthMm * k <= area.w && depthMm * k <= area.h) return s;
  }
  return 500;
}

/**
 * The largest standard scale (smallest denominator) at which a frame of `widthMm` by `depthMm`
 * fits a plan sheet of this paper; 1:500 when nothing fits (D-DS-250). Unit-tested.
 */
export function chooseScale(widthMm: number, depthMm: number, paper: SheetPaper): StandardScale {
  return chooseScaleIn(widthMm, depthMm, planDrawingArea(paper));
}

/** "1:100 at A3". */
export const scaleLabel = (s: number, paper: SheetPaper) => `1:${s} at ${paper}`;

/** The scale bar's length in metres and its labelled tick step (D-DS-250). */
export function scaleBar(s: number): { metres: number; step: number } {
  return s >= 200 ? { metres: 10, step: 2 } : { metres: 5, step: 1 };
}

// ---------------------------------------------------------------------------------------------
// Schedules (D-DS-255)

export interface ScheduleTable {
  key: 'doors' | 'windows' | 'furniture' | 'materials' | 'finishes' | 'revisions';
  title: string;
  columns: { head: string; width: number }[];
  rows: string[][];
  /** Printed when there are no rows. */
  empty: string;
}

const estimatedSource = (s: PlanSource) => stateOfSource(s) === 'estimated';
const mmText = (v: number, est: boolean) =>
  `${Math.round(v).toLocaleString('en-IN')}${est ? ' est.' : ''}`;
/** Ids in natural order ("door9" before "door10"), for stable schedules and drawing order. */
const byId = (a: { id: string }, b: { id: string }) =>
  a.id.localeCompare(b.id, 'en', { numeric: true });

const SWING_LABEL: Record<string, string> = {
  left: 'Hinged, left',
  right: 'Hinged, right',
  sliding: 'Sliding',
  none: 'No leaf',
};

/** Door, window, furniture and material rows for the chosen levels (lowest first). */
export function scheduleTables(
  scene: PlanScene,
  levels: readonly PlanLevel[],
  analyses: ReadonlyMap<string, PlanAnalysis>,
  chosen: PlanSheetsSpec['schedules'],
): ScheduleTable[] {
  const doors: string[][] = [];
  const windows: string[][] = [];
  const furniture: string[][] = [];
  const roomName = new Map(scene.rooms.map((r) => [r.id, r.name]));
  for (const level of levels) {
    const an = analyses.get(level.id)!;
    const sideNames = (sides: [string | null, string | null]) => {
      const names = sides.map((s) => (s ? (roomName.get(s) ?? 'Room') : 'Outside'));
      return names[0] === names[1] ? names[0]! : names.join(' and ');
    };
    for (const o of [...an.openings].sort((a, b) => byId(a.opening, b.opening))) {
      const est = estimatedSource(o.opening.provenance.source);
      if (o.opening.kind === 'window') {
        windows.push([
          o.opening.id,
          sideNames(o.sides).replace(' and Outside', '').replace('Outside and ', ''),
          mmText(o.opening.width_mm, est),
          mmText(o.opening.sill_mm, est),
          mmText(o.opening.sill_mm + o.opening.height_mm, est),
          level.name,
        ]);
      } else {
        doors.push([
          o.opening.kind === 'opening' ? `${o.opening.id} (open passage)` : o.opening.id,
          sideNames(o.sides),
          mmText(o.opening.width_mm, est),
          o.opening.kind === 'opening' ? 'No leaf' : (SWING_LABEL[o.opening.swing] ?? ''),
          level.name,
        ]);
      }
    }
    for (const f of [...scene.furniture].filter((x) => x.level_id === level.id).sort(byId)) {
      const at = { x: f.x_mm, y: f.y_mm };
      const room = an.rooms.find((r) => r.polygon && pointInPolygon(at, r.polygon));
      const est = f.size.source === 'demo_template' || f.size.source === 'user';
      const size = `${f.size.width_mm} × ${f.size.depth_mm} × ${f.size.height_mm}${est ? ' est.' : ''}`;
      furniture.push([
        f.item.label,
        room ? room.room.name : 'Not in a room',
        size,
        f.item.kind === 'demo_template' ? DEMO_FURNITURE_SOURCE : `Catalogue item ${f.item.ref}`,
        level.name,
      ]);
    }
  }
  const material = (id: string) => {
    const m = planMaterial(id);
    return m
      ? { name: m.label, source: 'Tatva sample finish, not a product' }
      : { name: id, source: "Not in Tatva's sample list" };
  };
  const materials: string[][] = [];
  if (scene.style.floor) {
    const m = material(scene.style.floor);
    materials.push(['Floors, whole home', m.name, `Plan style. ${m.source}`]);
  }
  if (scene.style.wall) {
    const m = material(scene.style.wall);
    materials.push(['Walls, whole home', m.name, `Plan style. ${m.source}`]);
  }
  const levelIds = new Set(levels.map((l) => l.id));
  for (const r of [...scene.rooms].filter((x) => levelIds.has(x.level_id)).sort(byId)) {
    if (!r.finishes) continue;
    for (const surface of ['floor', 'wall', 'ceiling'] as const) {
      const id = r.finishes[surface];
      if (!id) continue;
      const m = material(id);
      materials.push([`${r.name}, ${surface}`, m.name, `Room finish. ${m.source}`]);
    }
  }
  const tables: ScheduleTable[] = [];
  if (chosen.doors)
    tables.push({
      key: 'doors',
      title: 'Door schedule',
      columns: [
        { head: 'Id', width: 0.18 },
        { head: 'Room or rooms', width: 0.34 },
        { head: 'Width (mm)', width: 0.14 },
        { head: 'Swing', width: 0.16 },
        { head: 'Level', width: 0.18 },
      ],
      rows: doors,
      empty: 'No doors in this plan',
    });
  if (chosen.windows)
    tables.push({
      key: 'windows',
      title: 'Window schedule',
      columns: [
        { head: 'Id', width: 0.16 },
        { head: 'Room', width: 0.28 },
        { head: 'Width (mm)', width: 0.13 },
        { head: 'Sill (mm)', width: 0.12 },
        { head: 'Head (mm)', width: 0.13 },
        { head: 'Level', width: 0.18 },
      ],
      rows: windows,
      empty: 'No windows in this plan',
    });
  if (chosen.furniture)
    tables.push({
      key: 'furniture',
      title: 'Furniture schedule',
      columns: [
        { head: 'Item', width: 0.22 },
        { head: 'Room', width: 0.18 },
        { head: 'Size W × D × H (mm)', width: 0.2 },
        { head: 'Source', width: 0.26 },
        { head: 'Level', width: 0.14 },
      ],
      rows: furniture,
      empty: 'No furniture placed',
    });
  if (chosen.materials)
    tables.push({
      key: 'materials',
      title: 'Material schedule',
      columns: [
        { head: 'Surface', width: 0.3 },
        { head: 'Finish', width: 0.3 },
        { head: 'Source', width: 0.4 },
      ],
      rows: materials,
      empty: 'Finishes not chosen',
    });
  if (chosen.finishes) {
    // Scenario 2 W2.08: the finish schedule with the area of every surface, the skirting length and
    // the dado, from the same per-surface areas as the BOQ (quantities only, no rates).
    const sched = finishSchedule(scene, {
      generated_at: '1970-01-01T00:00:00.000Z',
      units: 'metric',
      analyses,
    });
    const finishRows: string[][] = [];
    for (const r of sched.rooms.filter((x) => levelIds.has(x.level_id ?? ''))) {
      if (r.status !== 'measured') {
        finishRows.push([r.room_name, 'Not measured', '', r.reason ?? '', '']);
        continue;
      }
      for (const sf of r.surfaces) {
        const what =
          sf.surface === 'floor'
            ? 'Floor'
            : sf.surface === 'ceiling'
              ? 'Ceiling'
              : `Wall ${sf.wall_id ?? ''}${sf.band === 'dado' ? `, dado to ${r.dado?.height_mm.toLocaleString('en-IN') ?? ''} mm` : ''}`;
        finishRows.push([
          r.room_name,
          what,
          sf.finish_label,
          `${sf.area.toFixed(2)} m²`,
          sf.skirting === null ? '' : `${sf.skirting.toFixed(2)} m`,
        ]);
      }
    }
    tables.push({
      key: 'finishes',
      title: 'Finish schedule',
      columns: [
        { head: 'Room', width: 0.22 },
        { head: 'Surface', width: 0.26 },
        { head: 'Finish', width: 0.24 },
        { head: 'Area', width: 0.14 },
        { head: 'Skirting', width: 0.14 },
      ],
      rows: finishRows,
      empty: 'No closed rooms to measure',
    });
  }
  return tables;
}

/** A block of one table on one schedule sheet. */
export interface ScheduleBlock {
  table: number;
  continued: boolean;
  /** Row indices into the table's rows; empty with `emptyLine` for a table without rows. */
  rows: number[];
  emptyLine: boolean;
}

/** Splits the tables over sheets: a title and a header always come with at least one row, and a
 * table that runs over continues on the next sheet under "(continued)". */
export function paginateSchedules(
  tables: ScheduleTable[],
  paper: SheetPaper,
  g: Geometry = geometry(paper),
): ScheduleBlock[][] {
  if (!tables.length) return [];
  const row = g.body * 1.9;
  const titleH = g.body * 3.2;
  const capacity = g.area.h - g.title * 2.4;
  const pages: ScheduleBlock[][] = [];
  let page: ScheduleBlock[] = [];
  let used = 0;
  const newPage = () => {
    pages.push(page);
    page = [];
    used = 0;
  };
  tables.forEach((t, ti) => {
    const total = Math.max(1, t.rows.length);
    let next = 0;
    let continued = false;
    while (next < total) {
      if (used + titleH + row * 2 > capacity && page.length) newPage();
      const fit = Math.max(1, Math.floor((capacity - used - titleH - row) / row));
      const take = Math.min(fit, total - next);
      page.push({
        table: ti,
        continued,
        rows: t.rows.length ? Array.from({ length: take }, (_, i) => next + i) : [],
        emptyLine: t.rows.length === 0,
      });
      used += titleH + row * (take + 1) + row * 0.6;
      next += take;
      continued = true;
      if (next < total) newPage();
    }
  });
  if (page.length) pages.push(page);
  return pages;
}

// ---------------------------------------------------------------------------------------------
// Drawing

const hex = (h: string): RGB => {
  const v = h.replace('#', '');
  return rgb(
    parseInt(v.slice(0, 2), 16) / 255,
    parseInt(v.slice(2, 4), 16) / 255,
    parseInt(v.slice(4, 6), 16) / 255,
  );
};
const C = tokens.color;
const PAPER = hex(C['chalk-1']);
const ROOM = hex(C['chalk-2']);
const INK = hex(C['ink-1']);
const WALL = hex(C['ink-2']);
const SOFT = hex(C['ink-3']);
const RULE = hex(C.n2);
const GOLD = hex(C.brand);
/** The sheet colours, from the tokens (W2.10 draws the set with the same ones). */
export const SHEET_COLOURS = { PAPER, ROOM, INK, WALL, SOFT, RULE, GOLD } as const;

export interface Fonts {
  spectral: PDFFont;
  plex: PDFFont;
  plexMedium: PDFFont;
  /** Code points every font can print. */
  chars: Set<number>;
}

/** Replaces characters the fonts cannot print with "?" (never drops them silently). */
export function printable(text: string, chars: ReadonlySet<number>): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (ch === '\n' || ch === '\t') out += ' ';
    else out += chars.has(cp) ? ch : '?';
  }
  return out;
}

export class Sheet {
  readonly texts: string[] = [];
  constructor(
    readonly page: PDFPage,
    readonly g: Geometry,
    readonly fonts: Fonts,
  ) {}

  /** Text at a top-down point (baseline). */
  text(
    s: string,
    x: number,
    y: number,
    size: number,
    font: PDFFont,
    color: RGB = INK,
    opts: { align?: 'left' | 'centre' | 'right'; rotate?: number } = {},
  ) {
    const t = printable(s, this.fonts.chars);
    this.texts.push(t);
    const w = font.widthOfTextAtSize(t, size);
    const dx = opts.align === 'centre' ? -w / 2 : opts.align === 'right' ? -w : 0;
    if (opts.rotate && opts.rotate !== 90) {
      // W1.04: any angle (anticlockwise on the page), centred along the rotated line.
      const a = (opts.rotate * Math.PI) / 180;
      this.page.drawText(t, {
        x: x + dx * Math.cos(a),
        y: this.g.h - y + dx * Math.sin(a),
        size,
        font,
        color,
        rotate: degrees(opts.rotate),
      });
      return;
    }
    if (opts.rotate) {
      // Rotated 90 degrees anticlockwise about (x, y), centred along the rotated line.
      this.page.drawText(t, {
        x,
        y: this.g.h - y + dx,
        size,
        font,
        color,
        rotate: degrees(opts.rotate),
      });
      return;
    }
    this.page.drawText(t, { x: x + dx, y: this.g.h - y, size, font, color });
  }

  line(a: Point, b: Point, width: number, color: RGB = INK, dash?: number[]) {
    this.page.drawLine({
      start: { x: a.x, y: this.g.h - a.y },
      end: { x: b.x, y: this.g.h - b.y },
      thickness: width,
      color,
      dashArray: dash,
    });
  }

  /** A path in top-down points. */
  path(
    d: string,
    o: { fill?: RGB; stroke?: RGB; width?: number; dash?: number[]; fillOpacity?: number },
  ) {
    this.page.drawSvgPath(d, {
      x: 0,
      y: this.g.h,
      color: o.fill,
      opacity: o.fillOpacity,
      borderColor: o.stroke,
      borderWidth: o.stroke ? (o.width ?? 0.5) : undefined,
      borderDashArray: o.dash,
    });
  }

  rect(
    x: number,
    y: number,
    w: number,
    h: number,
    o: { fill?: RGB; stroke?: RGB; width?: number },
  ) {
    this.page.drawRectangle({
      x,
      y: this.g.h - y - h,
      width: w,
      height: h,
      color: o.fill,
      borderColor: o.stroke,
      borderWidth: o.stroke ? (o.width ?? 0.5) : 0,
    });
  }
}

export const polyPath = (pts: Point[]) =>
  pts.length ? `M ${pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' L ')} Z` : '';

interface SheetHead {
  sheetNo: number;
  sheetCount: number;
  levelLine: string;
  scaleLine: string;
  northLine: string;
  facingLine: string;
}

function frame(sheet: Sheet, spec: PlanSheetsSpec, head: SheetHead, replaced: boolean) {
  const { g, fonts } = sheet;
  sheet.rect(0, 0, g.w, g.h, { fill: PAPER });
  sheet.rect(g.margin, g.margin, g.w - 2 * g.margin, g.h - 2 * g.margin, {
    stroke: INK,
    width: 0.8,
  });
  // Title block, bottom right.
  const tx = g.w - g.margin - g.titleW;
  const ty = g.h - g.margin - g.titleH;
  sheet.rect(tx, ty, g.titleW, g.titleH, { stroke: INK, width: 0.8 });
  sheet.line({ x: tx, y: ty + 1.2 }, { x: tx + g.titleW, y: ty + 1.2 }, 2.4, GOLD);
  const lh = g.body * 1.42;
  let y = ty + g.title + 8;
  sheet.text(spec.planName, tx + 8, y, g.title, fonts.spectral);
  y += lh + 3;
  const lines = [
    head.levelLine,
    `Sheet ${head.sheetNo} of ${head.sheetCount}`,
    head.scaleLine,
    `Date: ${spec.date}`,
    `Status: ${spec.statusLabel}`,
    'Lengths in mm',
    head.northLine,
    head.facingLine,
  ];
  for (const l of lines) {
    sheet.text(l, tx + 8, y, g.body, fonts.plex);
    y += lh;
  }
  sheet.text('Made in Tatva Plan Studio', tx + 8, y, g.body, fonts.plexMedium, SOFT);

  // Notes strip, bottom left (D-DS-255): always printed.
  const nx = g.margin;
  const nw = g.w - 2 * g.margin - g.titleW;
  sheet.rect(nx, ty, nw, g.titleH, { stroke: INK, width: 0.8 });
  let ny = ty + g.body * 2.2;
  sheet.text('Notes', nx + 8, ny, g.body, fonts.plexMedium);
  ny += lh + 2;
  const notes = [
    SHEET_DISCLAIMER,
    SHEET_PROVENANCE_KEY,
    spec.outputLevelLabel
      ? `Status ladder step: ${spec.statusLabel}. Output level: ${spec.outputLevelLabel}.`
      : `Status ladder step: ${spec.statusLabel}.`,
    SHEET_NOT_PRICES,
    ...(spec.issue ? [spec.issue.line] : []),
    ...(spec.issue?.stamp ? [spec.issue.stamp] : []),
  ];
  if (replaced) notes.push(SHEET_REPLACED_NOTE);
  for (const n of notes) {
    sheet.text(n, nx + 8, ny, g.body, fonts.plex);
    ny += lh;
  }
}

export function northArrow(sheet: Sheet, bearing: number) {
  const { g, fonts } = sheet;
  const r = g.title * 1.3;
  const cx = g.area.x + g.area.w - r - 6;
  const cy = g.area.y + r + g.title * 1.2;
  const a = (bearing * Math.PI) / 180;
  // Clockwise from the top of the sheet (top-down y).
  const dir = { x: Math.sin(a), y: -Math.cos(a) };
  const n = { x: -dir.y, y: dir.x };
  const tip = { x: cx + dir.x * r, y: cy + dir.y * r };
  const tail = { x: cx - dir.x * r, y: cy - dir.y * r };
  sheet.path(
    `M ${cx + r} ${cy} A ${r} ${r} 0 1 0 ${cx - r} ${cy} A ${r} ${r} 0 1 0 ${cx + r} ${cy} Z`,
    { stroke: INK, width: 0.6 },
  );
  sheet.path(polyPath([tip, { x: cx + n.x * r * 0.35, y: cy + n.y * r * 0.35 }, tail]), {
    fill: INK,
  });
  sheet.path(polyPath([tip, { x: cx - n.x * r * 0.35, y: cy - n.y * r * 0.35 }, tail]), {
    stroke: INK,
    width: 0.6,
  });
  sheet.text(
    'N',
    cx + dir.x * (r + g.body * 1.1),
    cy + dir.y * (r + g.body * 1.1) + g.body / 2.8,
    g.body,
    fonts.plexMedium,
    INK,
    { align: 'centre' },
  );
}

export function drawScaleBar(sheet: Sheet, s: number, k: number) {
  const { g, fonts } = sheet;
  const { metres, step } = scaleBar(s);
  const x0 = g.area.x;
  const y0 = g.area.y + g.area.h - g.barBand * 0.45;
  const unit = 1_000 * k; // points per metre
  const hgt = g.body * 0.7;
  for (let m = 0; m < metres; m += step) {
    sheet.rect(x0 + m * unit, y0 - hgt, step * unit, hgt, {
      fill: (m / step) % 2 === 0 ? INK : PAPER,
      stroke: INK,
      width: 0.4,
    });
  }
  for (let m = 0; m <= metres; m += step) {
    sheet.text(`${m}`, x0 + m * unit, y0 - hgt - 2.5, g.small, fonts.plex, INK, {
      align: 'centre',
    });
  }
  sheet.text(`${metres} m, scale 1:${s}`, x0 + metres * unit + 8, y0, g.small, fonts.plex, SOFT);
}

export function drawLevel(
  sheet: Sheet,
  scene: PlanScene,
  level: PlanLevel,
  an: PlanAnalysis,
  frameBounds: Bounds,
  s: number,
): number {
  const { g, fonts } = sheet;
  const k = PT_PER_MM / s;
  // The sheet's own layout (the same as `planDrawingArea(paper)` on plain sheets).
  const area = drawingAreaOf(g);
  const top = g.area.y + g.title * 2;
  const ox = g.area.x + (area.w - (frameBounds.maxX - frameBounds.minX) * k) / 2;
  const oy = top + (area.h - (frameBounds.maxY - frameBounds.minY) * k) / 2;
  const T = (p: Point): Point => ({
    x: ox + (p.x - frameBounds.minX) * k,
    y: oy + (p.y - frameBounds.minY) * k,
  });
  const poly = (pts: Point[]) => polyPath(pts.map(T));
  const view = levelView(scene, level.id);

  // Room floors.
  for (const r of [...an.rooms].sort((a, b) => byId(a.room, b.room))) {
    if (!r.polygon) continue;
    const outline = r.inner_polygon.length >= 3 ? r.inner_polygon : r.polygon;
    sheet.path(poly(outline), { fill: ROOM, stroke: RULE, width: 0.3 });
  }
  // Walls: the DS-014 faces cut at openings; glass walls as an outline.
  for (const band of [...wallBands(scene, an, level.id)].sort((a, b) =>
    a.wall_id < b.wall_id ? -1 : 1,
  )) {
    const outline = WALL_TYPES[band.kind].line === 'outline';
    for (const piece of band.pieces)
      sheet.path(poly(piece), outline ? { stroke: INK, width: 0.5 } : { fill: WALL });
  }
  for (const c of [...view.columns].sort(byId)) sheet.path(poly(columnPolygon(c)), { fill: WALL });

  // Furniture footprints (thin outlines).
  for (const f of [...scene.furniture].filter((x) => x.level_id === level.id).sort(byId)) {
    const a = (f.rotation_deg * Math.PI) / 180;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const hw = f.size.width_mm / 2;
    const hd = f.size.depth_mm / 2;
    const corners = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ].map(([x, y]) => ({ x: f.x_mm + x! * cos - y! * sin, y: f.y_mm + x! * sin + y! * cos }));
    sheet.path(poly(corners), { stroke: SOFT, width: 0.35 });
  }

  // Floor openings and stairs (as the DXF: dashed with a cross; UP with arrow and cut; DN dashed).
  for (const v of [...levelVoids(scene, level.id)].sort(byId)) {
    const outline = v.outline.map((p) => ({ x: p.x_mm, y: p.y_mm }));
    sheet.path(poly(outline), { stroke: INK, width: 0.4, dash: [3, 2] });
    if (outline.length >= 4) sheet.line(T(outline[0]!), T(outline[2]!), 0.4, INK, [3, 2]);
  }
  for (const st of [...scene.stairs].sort(byId)) {
    if (st.kind === 'spiral') continue;
    const up = st.from_level_id === level.id;
    const down = st.to_level_id === level.id;
    if (!up && !down) continue;
    const geo = stairGeometry(st, scene.levels);
    const dash = up ? undefined : [3, 2];
    sheet.path(poly(geo.footprint), { stroke: INK, width: 0.5, dash });
    for (const fl of geo.flights)
      for (const [a, b] of fl.riser_lines) sheet.line(T(a), T(b), 0.3, INK, dash);
    if (up) {
      const wl = geo.walking_line.map(T);
      for (let i = 1; i < wl.length; i++) sheet.line(wl[i - 1]!, wl[i]!, 0.4);
      sheet.path(poly([geo.arrow.tip, geo.arrow.left, geo.arrow.right]), { fill: INK });
      sheet.line(T(geo.cut[0]), T(geo.cut[1]), 0.5);
    }
    const at = T(geo.walking_line[0]!);
    sheet.text(up ? 'UP' : 'DN', at.x, at.y + g.small * 1.6, g.small, fonts.plexMedium, INK, {
      align: 'centre',
    });
  }

  // Openings: windows as glazing lines; hinged doors as a leaf and a dashed swing; others dashed.
  for (const o of [...an.openings].sort((a, b) => byId(a.opening, b.opening))) {
    if (!o.wall) continue;
    const w = o.wall;
    const a = pointAt(w, o.opening.offset_mm - o.opening.width_mm / 2);
    const c = pointAt(w, o.opening.offset_mm + o.opening.width_mm / 2);
    if (o.opening.kind === 'window') {
      const n = { x: -w.dir.y, y: w.dir.x };
      const off = w.wall.thickness_mm / 6;
      for (const d of [-off, 0, off])
        sheet.line(
          T({ x: a.x + n.x * d, y: a.y + n.y * d }),
          T({ x: c.x + n.x * d, y: c.y + n.y * d }),
          0.45,
        );
    } else if (
      o.opening.kind === 'door' &&
      (o.opening.swing === 'left' || o.opening.swing === 'right')
    ) {
      const side = o.opening.side;
      const hinge = o.opening.swing === 'left' ? a : c;
      const free = o.opening.swing === 'left' ? c : a;
      const tip = {
        x: hinge.x - w.dir.y * side * o.opening.width_mm,
        y: hinge.y + w.dir.x * side * o.opening.width_mm,
      };
      const sweep = (o.opening.swing === 'left') === (side === 1) ? 1 : 0;
      const [h, t, f] = [T(hinge), T(tip), T(free)];
      const r = o.opening.width_mm * k;
      sheet.line(h, t, 0.7);
      sheet.path(`M ${t.x} ${t.y} A ${r} ${r} 0 0 ${sweep} ${f.x} ${f.y}`, {
        stroke: SOFT,
        width: 0.4,
        dash: [2, 1.5],
      });
    } else {
      sheet.line(T(a), T(c), 0.5, SOFT, [3, 2]);
    }
  }

  // Room names and net areas.
  for (const r of [...an.rooms].sort((a, b) => byId(a.room, b.room))) {
    if (!r.polygon) continue;
    const p = T(interiorPoint(r.polygon));
    sheet.text(r.room.name, p.x, p.y - g.body * 0.2, g.body, fonts.plexMedium, INK, {
      align: 'centre',
    });
    sheet.text(
      `${(r.net_area_mm2 / 1_000_000).toFixed(1)} m²`,
      p.x,
      p.y + g.body * 1.1,
      g.small,
      fonts.plex,
      SOFT,
      { align: 'centre' },
    );
  }

  // W1.04: overall dimensions above and to the left over the outer wall faces (`outerExtents`, the
  // same rule as the SVG and the running dimensions), " est." when any wall on the level is
  // estimated.
  const ext = outerExtentsOf(an, scene);
  const tick = 3;
  if (ext) {
    const [x0, x1, y0, y1] = [ext.minX, ext.maxX, ext.minY, ext.maxY];
    const est = view.walls.some((w) => estimatedSource(w.length.source));
    const ya = T({ x: x0, y: y0 - 700 });
    const yb = T({ x: x1, y: y0 - 700 });
    sheet.line(ya, yb, 0.4, SOFT);
    for (const p of [ya, yb])
      sheet.line({ x: p.x, y: p.y - tick }, { x: p.x, y: p.y + tick }, 0.4, SOFT);
    sheet.text(mmText(ext.width_mm, est), (ya.x + yb.x) / 2, ya.y - 2.5, g.small, fonts.plex, INK, {
      align: 'centre',
    });
    const xa = T({ x: x0 - 700, y: y0 });
    const xb = T({ x: x0 - 700, y: y1 });
    sheet.line(xa, xb, 0.4, SOFT);
    for (const p of [xa, xb])
      sheet.line({ x: p.x - tick, y: p.y }, { x: p.x + tick, y: p.y }, 0.4, SOFT);
    sheet.text(mmText(ext.depth_mm, est), xa.x - 2.5, (xa.y + xb.y) / 2, g.small, fonts.plex, INK, {
      align: 'centre',
      rotate: 90,
    });
  } else {
    sheet.text(
      'This floor has no walls yet.',
      g.area.x + area.w / 2,
      top + area.h / 2,
      g.body,
      fonts.plex,
      SOFT,
      {
        align: 'centre',
      },
    );
  }

  // W1.04: the member's stored dimension lines (DS-029), drawn as the DXF draws them: extension
  // lines from the measured points (dashed for an end that is a fixed point), the line with end
  // ticks, and the number from the geometry, " est." unless both ends are measured corners.
  for (const d of storedDimensionLines(scene, view, an, level.id)) {
    const [a, b, la, lb] = [T(d.a), T(d.b), T(d.la), T(d.lb)];
    sheet.line(a, la, 0.3, SOFT, d.attached.a ? undefined : [2, 1.5]);
    sheet.line(b, lb, 0.3, SOFT, d.attached.b ? undefined : [2, 1.5]);
    sheet.line(la, lb, 0.4, SOFT);
    const len = Math.hypot(lb.x - la.x, lb.y - la.y) || 1;
    const u = { x: (lb.x - la.x) / len, y: (lb.y - la.y) / len };
    const n = { x: -u.y, y: u.x };
    for (const p of [la, lb])
      sheet.line(
        { x: p.x + (n.x - u.x) * tick * 0.7, y: p.y + (n.y - u.y) * tick * 0.7 },
        { x: p.x - (n.x - u.x) * tick * 0.7, y: p.y - (n.y - u.y) * tick * 0.7 },
        0.4,
        SOFT,
      );
    let deg = (Math.atan2(u.y, u.x) * 180) / Math.PI;
    // The sheet's y runs down, so [-90, 90) keeps text reading left to right or bottom to top,
    // as the overall dimension beside it and the DXF do.
    if (deg >= 90) deg -= 180;
    if (deg < -90) deg += 180;
    // Read from below or from the right: the text sits 2.5 pt on the upper side of the line.
    const rad = (deg * Math.PI) / 180;
    const mid = { x: (la.x + lb.x) / 2, y: (la.y + lb.y) / 2 };
    sheet.text(
      mmText(d.shown_mm, d.estimated),
      mid.x + Math.sin(rad) * 2.5,
      mid.y - Math.cos(rad) * 2.5,
      g.small,
      fonts.plex,
      INK,
      { align: 'centre', rotate: -deg },
    );
  }
  return k;
}

export function drawSchedules(sheet: Sheet, tables: ScheduleTable[], blocks: ScheduleBlock[]) {
  const { g, fonts } = sheet;
  const row = g.body * 1.9;
  const x0 = g.area.x;
  const w = g.area.w;
  let y = g.area.y + g.title * 1.6;
  sheet.text('Schedules', x0, y, g.title, fonts.spectral);
  y += g.title * 0.8;
  for (const b of blocks) {
    const t = tables[b.table]!;
    y += g.body * 2.2;
    sheet.text(
      b.continued ? `${t.title} (continued)` : t.title,
      x0,
      y,
      g.body * 1.2,
      fonts.plexMedium,
    );
    y += g.body;
    // Header.
    let cx = x0;
    y += row * 0.75;
    for (const col of t.columns) {
      sheet.text(col.head, cx + 2, y, g.small, fonts.plexMedium, SOFT);
      cx += col.width * w;
    }
    sheet.line({ x: x0, y: y + row * 0.3 }, { x: x0 + w, y: y + row * 0.3 }, 0.5, INK);
    if (b.emptyLine) {
      y += row;
      sheet.text(t.empty, x0 + 2, y, g.body, fonts.plex);
      sheet.line({ x: x0, y: y + row * 0.3 }, { x: x0 + w, y: y + row * 0.3 }, 0.3, RULE);
    }
    for (const ri of b.rows) {
      y += row;
      cx = x0;
      t.rows[ri]!.forEach((cell, ci) => {
        const colW = t.columns[ci]!.width * w - 4;
        sheet.text(
          clip(cell, fonts.plex, g.body, colW, fonts.chars),
          cx + 2,
          y,
          g.body,
          fonts.plex,
        );
        cx += t.columns[ci]!.width * w;
      });
      sheet.line({ x: x0, y: y + row * 0.3 }, { x: x0 + w, y: y + row * 0.3 }, 0.3, RULE);
    }
    y += row * 0.6;
  }
}

/** Shortens a cell to its column with an ellipsis-free "..." ending when it does not fit. */
export function clip(
  text: string,
  font: PDFFont,
  size: number,
  width: number,
  chars: ReadonlySet<number>,
) {
  const t = printable(text, chars);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  let out = t;
  while (out.length > 1 && font.widthOfTextAtSize(`${out}...`, size) > width)
    out = out.slice(0, -1);
  return `${out}...`;
}

/** The levels to draw, lowest first: the chosen ones, or every level. */
export function sheetLevels(scene: PlanScene, levelIds?: readonly string[] | null): PlanLevel[] {
  const all = levelsByElevation(scene);
  if (!levelIds || !levelIds.length) return all;
  const want = new Set(levelIds);
  return all.filter((l) => want.has(l.id));
}

/** The north line for the title block and whether to draw the arrow (D-DS-251). */
export function northInfo(scene: Pick<PlanScene, 'north' | 'facing'>): {
  bearing: number | null;
  line: string;
} {
  const n = planNorth(scene);
  if (!n) return { bearing: null, line: NORTH_NOT_SET };
  const how =
    n.source === 'from_facing'
      ? 'from the facing you chose'
      : n.source === 'site_verified'
        ? 'site verified'
        : n.source === 'drawing'
          ? 'from your drawing, confirmed by you'
          : 'set by you';
  return { bearing: n.bearing_deg, line: `North ${how}` };
}

/** Embeds the sheet fonts and works out the characters all three can print. */
export async function embedSheetFonts(pdf: PDFDocument, fontBytes: PlanSheetFonts): Promise<Fonts> {
  pdf.registerFontkit(fontkit);
  // Spectral is embedded whole: pdf-lib's subsetting drops some of its glyphs (seen on a test
  // render: "Ground floor" printed as "Gro d floor"). Plex subsets cleanly, as in J-25.
  const spectral = await pdf.embedFont(fontBytes.spectral, { subset: false });
  const plex = await pdf.embedFont(fontBytes.plex, { subset: true });
  const plexMedium = await pdf.embedFont(fontBytes.plexMedium, { subset: true });
  const sets = [spectral, plex, plexMedium].map((f) => new Set(f.getCharacterSet()));
  const chars = new Set([...sets[0]!].filter((c) => sets[1]!.has(c) && sets[2]!.has(c)));
  return { spectral, plex, plexMedium, chars };
}

export async function renderPlanSheets(
  spec: PlanSheetsSpec,
  fontBytes: PlanSheetFonts,
  hooks: PlanSheetsHooks = {},
): Promise<PlanSheetsResult> {
  const { scene } = spec;
  const pdf = await PDFDocument.create();
  pdf.setTitle(spec.planName);
  pdf.setCreator('Tatva');
  pdf.setProducer('Tatva');
  const fonts = await embedSheetFonts(pdf, fontBytes);

  const levels = sheetLevels(scene, spec.levelIds);
  const analyses = new Map(spec.analyses ?? []);
  for (const l of levels) if (!analyses.has(l.id)) analyses.set(l.id, analysePlan(scene, l.id));
  // W1.04: the frame also holds every stored dimension line on the chosen levels.
  const frameBounds = withPoints(
    planBounds(scene, FRAME_MARGIN_MM),
    levels.flatMap((l) =>
      storedDimensionPoints(
        storedDimensionLines(scene, levelView(scene, l.id), analyses.get(l.id)!, l.id),
      ),
    ),
    FRAME_MARGIN_MM / 2,
  );
  const s = chooseScale(
    frameBounds.maxX - frameBounds.minX,
    frameBounds.maxY - frameBounds.minY,
    spec.paper,
  );
  const tables = scheduleTables(scene, levels, analyses, spec.schedules);
  // W1.09: the revision table of a drawing issue, laid out like the schedules.
  if (spec.issue)
    tables.push({
      key: 'revisions',
      title: 'Revision table',
      columns: [
        { head: 'Revision', width: 0.1 },
        { head: 'Date', width: 0.14 },
        { head: 'Purpose', width: 0.2 },
        { head: 'Plan version', width: 0.12 },
        { head: 'Note', width: 0.26 },
        { head: 'Approval', width: 0.18 },
      ],
      rows: spec.issue.revisions,
      empty: 'No earlier issues.',
    });
  const schedulePages = paginateSchedules(tables, spec.paper);
  const total = levels.length + schedulePages.length;
  const north = northInfo(scene);
  const facingLine = scene.facing ? `Entrance faces ${scene.facing}` : 'Orientation not given';

  // Every text that comes from the plan, checked once so each sheet can carry the note.
  const planTexts = [
    spec.planName,
    ...levels.map((l) => l.name),
    ...scene.rooms.map((r) => r.name),
    ...tables.flatMap((t) => t.rows.flat()),
  ];
  const replaced = planTexts.some((t) => printable(t, fonts.chars) !== t.replace(/[\n\t]/g, ' '));

  await hooks.onTotal?.(total);
  const g = geometry(spec.paper);
  const drawn: DrawnSheet[] = [];
  let n = 0;
  const finish = async (sheet: Sheet, d: Omit<DrawnSheet, 'texts'>) => {
    drawn.push({ ...d, texts: sheet.texts });
    n += 1;
    if (hooks.onSheet && !(await hooks.onSheet(n, total))) throw new PlanSheetsStopped();
  };

  for (const level of levels) {
    const sheet = new Sheet(pdf.addPage([g.w, g.h]), g, fonts);
    frame(
      sheet,
      spec,
      {
        sheetNo: n + 1,
        sheetCount: total,
        levelLine: `Level: ${level.name}`,
        scaleLine: `Scale ${scaleLabel(s, spec.paper)}`,
        northLine: north.line,
        facingLine,
      },
      replaced,
    );
    sheet.text(`${level.name} plan`, g.area.x, g.area.y + g.title * 1.2, g.title, fonts.spectral);
    const k = drawLevel(sheet, scene, level, analyses.get(level.id)!, frameBounds, s);
    drawScaleBar(sheet, s, k);
    if (north.bearing !== null) northArrow(sheet, north.bearing);
    await finish(sheet, {
      kind: 'plan',
      level_id: level.id,
      scale: scaleLabel(s, spec.paper),
      north_arrow: north.bearing !== null,
    });
  }
  for (const blocks of schedulePages) {
    const sheet = new Sheet(pdf.addPage([g.w, g.h]), g, fonts);
    frame(
      sheet,
      spec,
      {
        sheetNo: n + 1,
        sheetCount: total,
        levelLine: 'Schedules',
        scaleLine: 'Scale: not applicable',
        northLine: north.line,
        facingLine,
      },
      replaced,
    );
    drawSchedules(sheet, tables, blocks);
    await finish(sheet, { kind: 'schedules', level_id: null, scale: null, north_arrow: false });
  }
  const bytes = await pdf.save();
  return { bytes, pageCount: pdf.getPageCount(), drawn, replacedCharacters: replaced };
}
