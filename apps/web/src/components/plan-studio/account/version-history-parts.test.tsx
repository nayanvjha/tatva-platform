// @vitest-environment jsdom
import { PlanScene, type PlanComparison, type PlanFurniture } from '@tatva/contracts';
import { applyPlanCommands, comparePlans, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changedText } from '../UndoToast';
import { VersionHistory } from './VersionHistory';

/** AHS-P03.6: the compare view lists modelled piece changes when the answer carries `parts`. */
const PLAN = '11111111-1111-4111-8111-111111111111';
const author = { id: '22222222-2222-4222-8222-222222222222', label: 'You' };
const summary = (version: number) => ({
  version,
  kind: 'save',
  note: null,
  status: 'user_edited',
  errors: 0,
  warnings: 0,
  author,
  created_at: '2026-11-30T06:00:00.000Z',
  restored_from: null,
  label: null,
});
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function tablePlan(): PlanScene {
  const p = createBlankPlan('Home');
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return applyPlanCommands(PlanScene.parse({ ...p, furniture: [table] }), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
    },
  ]);
}

let host: HTMLDivElement;
let root: Root;
let comparison: PlanComparison;

beforeEach(() => {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.includes('/compare?')) return Promise.resolve(json(200, comparison));
      if (url.includes('/versions?'))
        return Promise.resolve(json(200, { items: [summary(2), summary(1)], next_cursor: null }));
      return Promise.resolve(
        json(200, {
          id: PLAN,
          title: 'Home',
          current_version: 2,
          status: 'user_edited',
          errors: 0,
          warnings: 0,
          updated_at: '2026-11-30T06:00:00.000Z',
          project_id: null,
          scene: createBlankPlan('Home'),
          findings: [],
          ladder: [],
        }),
      );
    }),
  );
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const wait = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

async function openCompare() {
  act(() =>
    root.render(
      <VersionHistory
        open
        onClose={() => undefined}
        accountPlanId={PLAN}
        simple={false}
        onRestored={() => undefined}
      />,
    ),
  );
  await wait();
  const buttons = [...document.querySelectorAll('button')].filter(
    (b) => b.textContent === 'Compare with current',
  );
  act(() => buttons[buttons.length - 1]!.click());
  await wait();
}

describe('VersionHistory part changes (AHS-P03.6)', () => {
  it('lists each changed part with its box before and after', async () => {
    const a = tablePlan();
    const b = applyPlanCommands(a, [
      { type: 'edit_part_params', furniture_id: 'table_1', params: { table_height: 500 } },
    ]);
    comparison = comparePlans(a, b);
    await openCompare();
    const table = document.querySelector('[data-testid="part-changes"]');
    expect(table).not.toBeNull();
    expect(table!.textContent).toContain('Table: top (changed: size or place)');
    expect(table!.textContent).toContain('1200 x 600 x 25 mm');
  });

  it('shows no part table when the answer has no parts (switch off)', async () => {
    const a = createBlankPlan('Home');
    comparison = comparePlans(a, a);
    await openCompare();
    expect(document.querySelector('[data-testid="part-changes"]')).toBeNull();
  });

  it('the undo toast reads a part summary as a change', () => {
    expect(changedText('Table height 450 mm to 500 mm')).toBe(
      'Changed: Table height 450 mm to 500 mm.',
    );
  });
});
