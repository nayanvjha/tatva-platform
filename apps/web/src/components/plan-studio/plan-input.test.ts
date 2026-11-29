import { applyPlanCommand, createBlankPlan, planDxf } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import { webFlagOn } from '../../lib/web-features';
import { ACCEPT_WITH_DXF, DWG_NOT_AVAILABLE, loadPlanFile, sniff } from './upload';

/** G-21: Plan Studio's plan input: DXF read in the browser, DWG refused, the flag's defaults. */
const file = (parts: BlobPart[], name: string) => new File(parts, name);

describe('plan input upload (G-21)', () => {
  it('knows DXF and DWG by their first bytes, not their names', async () => {
    expect(await sniff(new Blob(['  0\nSECTION\n  2\nHEADER\n']))).toBe('dxf');
    expect(await sniff(new Blob(['999\nmade by a tool\n0\nSECTION\n']))).toBe('dxf');
    expect(await sniff(new Blob(['AC1027\u0000\u0000rest']))).toBe('dwg');
    expect(await sniff(new Blob(['<html>0\nSECTION</html>']))).toBeNull();
    expect(ACCEPT_WITH_DXF).toContain('.dxf');
  });

  it('reads a DXF into walls with the switch on, and refuses it with the switch off', async () => {
    const plan = applyPlanCommand(createBlankPlan('Box'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4000,
      h_mm: 3000,
      name: 'Bedroom',
      room_type: 'bedroom',
    });
    const f = file([planDxf(plan)], 'box.dxf');
    const on = await loadPlanFile(f, () => {}, { planInput: true });
    expect(on.ok && 'dxf' in on && on.dxf.walls.length).toBe(4);
    const off = await loadPlanFile(f, () => {});
    expect(off.ok).toBe(false);
  });

  it('says DWG is not available yet, and a DXF with no walls asks to trace them', async () => {
    const dwg = await loadPlanFile(file(['AC1032 binary'], 'home.dwg'), () => {}, {
      planInput: true,
    });
    expect(dwg).toEqual({ ok: false, reason: DWG_NOT_AVAILABLE });
    const empty = await loadPlanFile(
      file(['0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n'], 'e.dxf'),
      () => {},
      { planInput: true },
    );
    expect(empty).toEqual({
      ok: false,
      reason: 'We could not find walls. Try drawing them over the picture.',
    });
  });

  it('is on in local and staging and off in production unless PLAN_INPUT says otherwise', () => {
    expect(webFlagOn('plan_input', { APP_ENV: 'staging' })).toBe(true);
    expect(webFlagOn('plan_input', { APP_ENV: 'production' })).toBe(false);
    expect(webFlagOn('plan_input', { APP_ENV: 'production', PLAN_INPUT: 'on' })).toBe(true);
  });
});
