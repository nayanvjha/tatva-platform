import type { PlanScene } from '@tatva/contracts';
import { applyPlanCommands, BENCHMARK_HOME, planBounds } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import {
  A3_NO_SECTIONS,
  A3_NOT_INCLUDED,
  A3_RCP_OFF,
  a3SectionEmpty,
  elevationGrid,
  planA3Set,
  sheetNumber,
  titleBlockLines,
  type A3SetInclude,
} from './a3-set-pdf';

/** Scenario 2 W2.10: sheet numbering, index order, omission notes and title block lines. */
const ALL: A3SetInclude = { plans: true, elevations: true, sections: true, rcp: true, schedules: true };

/** The benchmark home with two section lines across it and a cove in the living room. */
function benchmarkWithViews(): PlanScene {
  const b = planBounds(BENCHMARK_HOME, 0);
  const mx = Math.round((b.minX + b.maxX) / 2);
  const my = Math.round((b.minY + b.maxY) / 2);
  return applyPlanCommands(BENCHMARK_HOME, [
    {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: mx, y_mm: b.minY - 500 },
      b: { x_mm: mx, y_mm: b.maxY + 500 },
      name: 'Section A',
      id: 'sec-a',
    },
    {
      type: 'add_section_line',
      level_id: 'l1',
      a: { x_mm: b.minX - 500, y_mm: my },
      b: { x_mm: b.maxX + 500, y_mm: my },
      name: 'Section B',
      id: 'sec-b',
    },
    {
      type: 'add_ceiling_feature',
      room_id: 'room1',
      kind: 'cove',
      offset_mm: 300,
      depth_mm: 150,
      id: 'cove1',
    },
  ]);
}

describe('W2.10 sheet numbers', () => {
  it('numbers the cover A-001 and each kind in its own hundred', () => {
    expect(sheetNumber('cover', 0)).toBe('A-001');
    expect(sheetNumber('plan', 0)).toBe('A-101');
    expect(sheetNumber('elevation', 2)).toBe('A-203');
    expect(sheetNumber('section', 1)).toBe('A-302');
    expect(sheetNumber('rcp', 0)).toBe('A-401');
    expect(sheetNumber('schedules', 0)).toBe('A-501');
  });
});

describe('W2.10 set plan', () => {
  it('orders plans, elevations, sections, ceiling plans and schedules, numbered without gaps', () => {
    const { sheets, omitted } = planA3Set({ scene: benchmarkWithViews(), include: ALL });
    const kinds = sheets.map((s) => s.kind);
    const order = ['plan', 'elevation', 'section', 'rcp', 'schedules'];
    expect([...new Set(kinds)]).toEqual(order);
    expect(kinds).toEqual([...kinds].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    for (const kind of order) {
      const numbers = sheets.filter((s) => s.kind === kind).map((s) => s.number);
      expect(numbers).toEqual(numbers.map((_, i) => sheetNumber(kind as never, i)));
    }
    expect(sheets.filter((s) => s.kind === 'section').map((s) => s.title)).toEqual([
      'Section A',
      'Section B',
    ]);
    // Every room of the benchmark with walls to draw has its own elevation sheet.
    expect(sheets.filter((s) => s.kind === 'elevation').length).toBeGreaterThanOrEqual(5);
    expect(omitted).toEqual([]);
    // Drawing sheets have a standard scale; schedules have none.
    for (const s of sheets) expect(s.kind === 'schedules' ? s.scale === null : s.scale! > 0).toBe(true);
  });

  it('AC-03: with no section lines the index notes it and no section sheet is planned', () => {
    const { sheets, omitted } = planA3Set({ scene: BENCHMARK_HOME, include: ALL });
    expect(sheets.some((s) => s.kind === 'section')).toBe(false);
    expect(omitted).toContain(A3_NO_SECTIONS);
  });

  it('notes a section line that cuts no wall, a part left out, and ceiling plans switched off', () => {
    const b = planBounds(BENCHMARK_HOME, 0);
    const scene = applyPlanCommands(BENCHMARK_HOME, [
      {
        type: 'add_section_line',
        level_id: 'l1',
        a: { x_mm: b.maxX + 5_000, y_mm: b.minY },
        b: { x_mm: b.maxX + 5_000, y_mm: b.maxY },
        name: 'Outside',
        id: 'sec-out',
      },
    ]);
    const { sheets, omitted } = planA3Set({
      scene,
      include: { ...ALL, elevations: false, rcp: false },
      rcpOff: true,
    });
    expect(omitted).toEqual([
      A3_NOT_INCLUDED('Elevations'),
      a3SectionEmpty('Outside'),
      A3_RCP_OFF,
    ]);
    expect([...new Set(sheets.map((s) => s.kind))]).toEqual(['plan', 'schedules']);
  });
});

describe('W2.10 elevation grid', () => {
  it('puts four walls of one room on one sheet at 1:50', () => {
    const walls = [
      { w: 4_000, h: 2_850 },
      { w: 3_000, h: 2_850 },
      { w: 4_000, h: 2_850 },
      { w: 3_000, h: 2_850 },
    ];
    const g = elevationGrid(walls, { w: 1_115, h: 520 });
    expect(g.scale).toBe(50);
    expect(g.cols * g.rows).toBeGreaterThanOrEqual(4);
  });
});

describe('W2.10 title block', () => {
  it('AC-02: names the sheet, revision, version, scale at A3, output level and approval', () => {
    const lines = titleBlockLines(
      {
        projectName: 'Rao home',
        revision: 'B',
        version: 3,
        date: '2 Dec 2026',
        outputLevelLabel: 'Level 2: Measured layout',
        approvalLine: 'Awaiting approval',
        statusLabel: 'Rule checked',
      },
      { number: 'A-201', n: 4, total: 12, title: 'Kitchen elevations', scale: 50 },
      'North not set',
    );
    expect(lines).toEqual([
      'Project: Rao home',
      'Sheet A-201, 4 of 12: Kitchen elevations',
      'Scale 1:50 at A3',
      'Revision B, plan version 3',
      'Date: 2 Dec 2026',
      'Output level: Level 2: Measured layout',
      'Approval: Awaiting approval',
      'Status: Rule checked. Lengths in mm. North not set.',
    ]);
  });
});
