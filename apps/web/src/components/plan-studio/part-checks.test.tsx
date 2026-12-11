// @vitest-environment jsdom
import {
  PART_PREVIEW_LABEL,
  type PartInspectionView,
  PlanScene,
  type PlanFurniture,
} from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WEB_FLAG_VARS, webFlagOn } from '@/lib/web-features';
import { FurnitureFlag, PartModelFlag } from './furniture-flag';
import { FurniturePanel } from './FurniturePanels';
import { PART_CHECKS_COPY, PartChecks, PieceChecks } from './PartChecks';

/**
 * AHS-P03.3 acceptance 2: the selected piece's read-only Part checks render their findings in plain
 * words with the label, and nothing renders while `part_model` is off or the piece has no spec.
 */

function tablePlan(params: Record<string, number> | null, width = 1_200): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Home'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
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
  const plan = PlanScene.parse({ ...p, furniture: [table] });
  if (!params) return plan;
  const next = applyPlanCommands(plan, [
    { type: 'set_part_spec', furniture_id: 'table_1', family: 'table', params },
  ]);
  // A plan size that differs from the parts' outer size (PART-PLAN-01).
  return {
    ...next,
    furniture: next.furniture.map((f) => ({ ...f, size: { ...f.size, width_mm: width } })),
  };
}

const PARAMS = { overall_width: 1200, overall_depth: 600, table_height: 750 };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (el: ReactElement, partModel: boolean) =>
  act(() =>
    root.render(
      <FurnitureFlag.Provider value>
        <PartModelFlag.Provider value={partModel}>{el}</PartModelFlag.Provider>
      </FurnitureFlag.Provider>,
    ),
  );
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);

describe('PartChecks (AHS-P03.3)', () => {
  it('renders the findings in plain words, the label, and a parts table with headers', () => {
    render(<PieceChecks plan={tablePlan(PARAMS, 1_100)} id="table_1" />, true);
    expect(q('part-checks')).not.toBeNull();
    expect(q('part-checks-label')!.textContent).toBe(PART_PREVIEW_LABEL);
    expect(q('part-checks-summary')!.textContent).toContain('Needs attention.');
    const items = [...host.querySelectorAll('[data-testid="part-checks-findings"] li')].map(
      (li) => li.textContent ?? '',
    );
    expect(items).toContainEqual(
      expect.stringContaining(
        'Important issue: The size of this piece on the plan differs from the outer size of its parts by 100 mm.',
      ),
    );
    expect(items.join(' ')).toContain('Rule PART-PLAN-01. Checked on your plan');
    // One table per part, captioned with its name, with row headers; sizes in whole millimetres.
    const table = q('part-checks-table')!;
    const captions = [...table.querySelectorAll('caption')].map((c) => c.textContent);
    expect(captions).toContain('Top');
    expect(captions).toContain('Leg front left');
    const heads = [...table.querySelectorAll('tbody th')].map((th) => th.getAttribute('scope'));
    expect(heads.every((x) => x === 'row')).toBe(true);
    expect(table.textContent).toContain('1200 x 600 x');
    expect(table.textContent).toContain(PART_CHECKS_COPY.notMeasured);
    expect(host.textContent).toContain(PART_CHECKS_COPY.fromSpec);
    // No editing control in the section.
    expect(q('part-checks')!.querySelectorAll('button, input, select, textarea')).toHaveLength(0);
  });

  it('a clean piece with no 3D preview says it was not checked, not that it passed', () => {
    render(<PieceChecks plan={tablePlan(PARAMS)} id="table_1" />, true);
    expect(q('part-checks-summary')!.textContent).toContain('Not checked.');
    expect(q('part-checks-summary')!.textContent).toContain('has not been built yet');
    expect(q('part-checks-label')!.textContent).toBe(PART_PREVIEW_LABEL);
  });

  it('is hidden when part_model is off, and for a piece with no part spec', () => {
    render(<PieceChecks plan={tablePlan(PARAMS)} id="table_1" />, false);
    expect(q('part-checks')).toBeNull();
    render(<PieceChecks plan={tablePlan(null)} id="table_1" />, true);
    expect(q('part-checks')).toBeNull();
  });

  it('shows inside the furniture inspector only with the flag on', () => {
    const plan = tablePlan(PARAMS);
    const panel = (
      <FurniturePanel
        plan={plan}
        id="table_1"
        units="metric"
        findings={[]}
        run={() => undefined}
        onDone={() => undefined}
      />
    );
    render(panel, false);
    expect(q('furniture-panel')).not.toBeNull();
    expect(q('part-checks')).toBeNull();
    render(panel, true);
    expect(q('furniture-panel')!.contains(q('part-checks'))).toBe(true);
  });

  it('words: no em dash, no bare AI, no strength or safety claim', () => {
    const view: PartInspectionView = {
      object_id: 'table_1',
      summary: 'pass',
      summary_text: 'No problems found in the shape checks of this piece.',
      label: PART_PREVIEW_LABEL,
      checks_version: 'part-checks-1',
      measured_from: 'preview',
      layers: [1, 2, 3],
      parts: [],
      findings: [],
    };
    render(<PartChecks view={view} />, true);
    const text = [host.textContent ?? '', ...Object.values(PART_CHECKS_COPY)].join(' ');
    expect(text).toContain('Looks good.');
    expect(text).not.toContain('—');
    expect(text).not.toMatch(/(?<!Tatva )\bAI\b/);
    expect(text).not.toMatch(/\b(?:safe|strong|stable|buildable)\b/i);
  });

  it('the web switch is PART_MODEL: on unless set off outside production, off in production', () => {
    expect(WEB_FLAG_VARS.part_model).toBe('PART_MODEL');
    expect(webFlagOn('part_model', { APP_ENV: 'production' })).toBe(false);
    expect(webFlagOn('part_model', { APP_ENV: 'production', PART_MODEL: 'on' })).toBe(true);
    expect(webFlagOn('part_model', { APP_ENV: 'staging', PART_MODEL: 'off' })).toBe(false);
  });
});
