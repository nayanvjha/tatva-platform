import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommands,
  cabinetsView,
  createBlankPlan,
  kitchenLayoutCandidates,
  runsFromCandidate,
} from '@tatva/design';
import { PlanScene } from '@tatva/contracts';
import { loadFonts } from '../jobs/board-export';
import { renderCabinetSchedulePdf } from './cabinet-schedule-pdf';

/** Scenario 2 W3.03: the cabinet schedule PDF prints every module, the findings and the estimate. */
describe('cabinet schedule PDF', () => {
  it('lists each module with its size, the hardware and the sheet estimate, and no price', async () => {
    const s = applyPlanCommands(createBlankPlan('Kitchen flat'), [
      {
        type: 'add_rect_room',
        x_mm: 0,
        y_mm: 0,
        w_mm: 3_600,
        h_mm: 2_400,
        name: 'Kitchen',
        room_type: 'kitchen',
      },
    ]);
    const an = analysePlan(s);
    const l = kitchenLayoutCandidates(s, an, s.rooms[0]!.id).candidates.find(
      (c) => c.kind === 'l_shape' && c.fits,
    )!;
    const scene = PlanScene.parse({
      ...s,
      cabinet_runs: runsFromCandidate(l, an, s.levels[0]!.id, 'k').runs,
    });
    const view = cabinetsView('00000000-0000-4000-8000-000000000001', 2, scene);
    const out = await renderCabinetSchedulePdf(
      { title: 'Kitchen flat', version: 2, date: '3 Dec 2026', view, level: 1 },
      loadFonts(),
    );
    expect(out.pageCount).toBeGreaterThanOrEqual(1);
    expect(out.bytes.byteLength).toBeGreaterThan(1_000);
    const all = out.texts.join('\n');
    expect(all).toContain('Cabinet schedule');
    expect(out.texts.filter((t) => /^\d+\. .+: \d+ x \d+ x \d+/.test(t)).length).toBe(
      view.schedule.length,
    );
    expect(all).toContain('Board sheets (estimate)');
    expect(all).toMatch(/Needs professional review/);
    expect(all).not.toMatch(/₹|Rs\.? ?\d/);
  });
});
