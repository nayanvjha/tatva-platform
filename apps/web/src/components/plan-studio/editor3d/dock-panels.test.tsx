// @vitest-environment jsdom
import type { PlanExport } from '@tatva/contracts';
import {
  analysePlan,
  checksView,
  comparePlanPieces,
  comparePlans,
  defaultLevel,
  focusLevel,
  redoDesign,
  runDesign,
  startDesignHistory,
  undoDesign,
  validatePlan,
  type DesignHistory,
  type DesignState,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixturePlan } from '../fixture';
import { polyfillDialog } from '../options/test-helpers';
import { exportIsStale, PART_EXPORT_COPY, PartExportCard } from '../PartExportCard';
import { compareRows } from './ComparePanel';
import { frameCamera } from './frame';
import { HISTORY_COPY, HistoryPanel } from './HistoryPanel';
import { historyRows, SIMPLE_HISTORY_ROWS, stepHistory } from './history';
import { JOBS_COPY, JobsPanel } from './JobsPanel';
import { countWords, validationGroups } from './validation';
import { ValidationPanel } from './ValidationPanel';

/**
 * AHS-P05.8: the dock's History (from the one design history, undo from the list), the compare
 * list (equal to the engine's comparisons), Validation (grouped, framed, Simple and Professional),
 * Jobs (honest states) and stale piece exports refused with "Make again".
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  polyfillDialog();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const buttons = (text: string) =>
  [...host.querySelectorAll('button')].filter((b) => b.textContent?.includes(text));
const click = (el: Element | undefined | null) =>
  act(() => {
    (el as HTMLElement).click();
  });

/** The furnished plan with two edits: the sofa resized, then the table moved. */
function twoEdits(): { h: DesignHistory; stamps: WeakMap<DesignState, number> } {
  const stamps = new WeakMap<DesignState, number>();
  let h = startDesignHistory(fixturePlan('furnished'));
  const step = (commands: Parameters<typeof runDesign>[1]['commands'], at: number) => {
    const r = runDesign(h, { commands, lock_changes: [] });
    if (!r.ok) throw new Error('refused');
    h = r.history;
    stamps.set(h.present, at);
  };
  step([{ type: 'resize_furniture', id: 'sofa_1', width_mm: 2_000, depth_mm: 800 }], 1_000);
  step([{ type: 'move_furniture', id: 'table_1', by: { dx_mm: 300, dy_mm: 400 } }], 2_000);
  return { h, stamps };
}

describe('History rows (AHS-P05.8)', () => {
  it('lists both edits newest first, in words, and undoes back to a row in one update', () => {
    const { h, stamps } = twoEdits();
    const rows = historyRows(h, 'metric', stamps);
    expect(rows.map((r) => [r.words, r.done, r.steps, r.at])).toEqual([
      ['Table moved 500 mm', true, 1, 2_000],
      ['Sofa resized to 2000 by 800 by 750 mm', true, 2, 1_000],
    ]);
    // "Undo back to here" on the oldest row undoes both; the rows stay, as undone, to redo.
    const back = stepHistory(h, rows[1]!.steps, undoDesign, redoDesign);
    expect(back.present.plan.furniture.find((f) => f.id === 'sofa_1')!.size.width_mm).toBe(1_800);
    const after = historyRows(back, 'metric', stamps);
    expect(after.map((r) => [r.done, r.steps])).toEqual([
      [false, -2],
      [false, -1],
    ]);
    expect(stepHistory(back, -2, undoDesign, redoDesign).present).toBe(h.present);
  });

  it('keeps the newest 10 in Simple', () => {
    let h = startDesignHistory(fixturePlan('furnished'));
    for (let i = 0; i < 12; i++) {
      const r = runDesign(h, {
        commands: [{ type: 'move_furniture', id: 'lamp_1', by: { dx_mm: 10, dy_mm: 0 } }],
        lock_changes: [],
      });
      if (r.ok) h = r.history;
    }
    expect(historyRows(h, 'metric', new WeakMap(), SIMPLE_HISTORY_ROWS)).toHaveLength(10);
    expect(historyRows(h, 'metric', new WeakMap())).toHaveLength(12);
  });

  it('the panel undoes from the list; a viewer gets no undo; Professional can compare', () => {
    const { h, stamps } = twoEdits();
    const rows = historyRows(h, 'metric', stamps);
    const onSteps = vi.fn();
    const render = (pro: boolean, viewOnly: boolean) =>
      act(() =>
        root.render(
          <HistoryPanel
            rows={rows}
            pro={pro}
            viewOnly={viewOnly}
            canUndo
            canRedo={false}
            onUndo={() => {}}
            onRedo={() => {}}
            onSteps={onSteps}
            beforeOf={(i) => [...h.past, h.present][i]?.plan ?? null}
            now={h.present.plan}
            levelId={defaultLevel(h.present.plan).id}
            onVersions={null}
          />,
        ),
      );
    render(false, false);
    const undoTo = buttons(HISTORY_COPY.undoTo);
    expect(undoTo).toHaveLength(2);
    click(undoTo[1]);
    expect(onSteps).toHaveBeenCalledWith(2);
    expect(buttons(HISTORY_COPY.compare)).toHaveLength(0);

    render(false, true);
    expect(buttons(HISTORY_COPY.undoTo)).toHaveLength(0);
    expect(buttons(HISTORY_COPY.undo)).toHaveLength(0);

    render(true, false);
    expect(host.textContent).toContain(HISTORY_COPY.versionsSaveFirst);
    click(buttons(HISTORY_COPY.compare)[1]);
    const list = document.querySelector('[data-testid="editor3d-compare-list"]');
    expect(list?.textContent).toContain('Sofa (resized)');
    expect(list?.textContent).toContain('1800 x 800 x 750 mm');
    expect(list?.textContent).toContain('2000 x 800 x 750 mm');
    expect(list?.textContent).toContain('Table (moved)');
  });
});

describe('Compare list (AHS-P05.8)', () => {
  it('equals the engine comparisons for a fixture pair, under 500 ms', () => {
    const { h } = twoEdits();
    const a = h.past[0]!.plan;
    const b = h.present.plan;
    const t0 = performance.now();
    const rows = compareRows(a, b);
    const ms = performance.now() - t0;
    const engine = comparePlans(a, b);
    const pieces = comparePlanPieces(a, b);
    expect(rows.filter((r) => r.kind === 'piece').map((r) => r.key)).toEqual(
      pieces.map((p) => `p-${p.object_id}`),
    );
    expect(rows.filter((r) => r.kind === 'room')).toHaveLength(
      engine.rooms.added.length + engine.rooms.removed.length + engine.rooms.resized.length,
    );
    expect(rows.filter((r) => r.kind === 'part')).toHaveLength(
      (engine.parts ?? []).reduce((n, p) => n + p.rows.length, 0),
    );
    expect(ms).toBeLessThan(500);
  });
});

describe('Validation (AHS-P05.8)', () => {
  const doc = fixturePlan('furnished');
  const level = defaultLevel(doc).id;
  const analysis = analysePlan(focusLevel(doc, level));
  const findings = validatePlan(doc, analysis, {});
  const groups = validationGroups(checksView(doc, findings, {}), []);

  it('groups the checks worst first, each with its words', () => {
    expect(groups.map((g) => g.words)).toEqual(['Needs attention', 'Not checked']);
    expect(countWords(groups)).toBe('4 checks need a look');
  });

  it('Simple shows the count and the top three; Professional every row with its rule id', () => {
    const onShow = vi.fn();
    act(() =>
      root.render(
        <ValidationPanel groups={groups} pro={false} partsVersion={null} onShow={onShow} />,
      ),
    );
    expect(host.textContent).toContain('4 checks need a look');
    const rows = host.querySelectorAll('[data-testid="editor3d-finding"]');
    expect(rows).toHaveLength(3);
    expect(host.querySelector('[data-testid="editor3d-rule-id"]')).toBeNull();
    expect(host.textContent).toContain('Needs attention');

    act(() =>
      root.render(<ValidationPanel groups={groups} pro partsVersion={null} onShow={onShow} />),
    );
    expect(host.querySelectorAll('[data-testid="editor3d-finding"]')).toHaveLength(
      groups.reduce((n, g) => n + g.rows.length, 0),
    );
    const ids = [...host.querySelectorAll('[data-testid="editor3d-rule-id"]')].map(
      (e) => e.textContent,
    );
    expect(ids).toContain('PL-FURN-02');
    expect(host.textContent).toContain('plan-rules-2026.11-v2');
    const lamp = [...host.querySelectorAll('[data-testid="editor3d-finding"]')].find((b) =>
      b.textContent?.includes('PL-FURN-02'),
    );
    click(lamp);
    expect(onShow.mock.calls[0]![0]).toEqual(['lamp_1']);
  });

  it('frames the named piece: the camera looks at its centre', () => {
    const lamp = doc.furniture.find((f) => f.id === 'lamp_1')!;
    const cam = frameCamera(focusLevel(doc, level), analysis, ['lamp_1'], 0.5)!;
    expect(cam.target.x).toBeCloseTo(lamp.x_mm / 1000, 6);
    expect(cam.target.z).toBeCloseTo(lamp.y_mm / 1000, 6);
    expect(cam.yaw).toBe(0.5);
    expect(frameCamera(focusLevel(doc, level), analysis, ['nothing'], 0)).toBeNull();
  });
});

describe('Jobs (AHS-P05.8)', () => {
  it('says why there are no previews on a device plan or with the switch off', () => {
    const plan = fixturePlan('furnished');
    act(() => root.render(<JobsPanel on={false} accountPlanId={null} plan={plan} />));
    expect(host.textContent).toContain(JOBS_COPY.off);
    act(() => root.render(<JobsPanel on accountPlanId={null} plan={plan} />));
    expect(host.textContent).toContain(JOBS_COPY.device);
  });
});

describe('Stale piece exports (AHS-P05.8)', () => {
  it('refuses a file of an older saved version and offers "Make again"', async () => {
    expect(exportIsStale({ version: 3 }, 5)).toBe(true);
    expect(exportIsStale({ version: 5 }, 5)).toBe(false);
    const ready = {
      id: '00000000-0000-4000-8000-000000000001',
      version: 3,
      status: 'ready',
      stage: 'ready',
      progress_done: 1,
      progress_total: 1,
      url: 'https://example.invalid/file.glb',
      file_name: 'piece-table_1-v3.glb',
    } as unknown as PlanExport;
    const createPart = vi.fn(() => Promise.resolve(ready));
    act(() =>
      root.render(
        <PartExportCard
          account={{
            planId: 'p',
            savedVersion: 5,
            unsaved: false,
            client: {
              create: vi.fn(),
              get: vi.fn(),
              remove: vi.fn(),
              createPart,
            },
          }}
          piece={{ id: 'table_1', name: 'Table' }}
        />,
      ),
    );
    click(buttons('Make the GLB')[0]);
    await act(() => Promise.resolve());
    expect(host.textContent).toContain(PART_EXPORT_COPY.stale(3, 5));
    expect(host.querySelector('a[download]')).toBeNull();
    expect(buttons(PART_EXPORT_COPY.makeAgain)).toHaveLength(1);
  });
});
