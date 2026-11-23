// @vitest-environment jsdom
import { applyPlanCommand, type CaptureState, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpatialCaptureConfirm } from './SpatialCaptureConfirm';
import { initialCaptureState, planNeedsCapture } from './spatial-capture';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** SI-003: an uploaded plan (extracted walls) needs the confirm-geometry gate; a Studio plan does
 * not. The checklist lets the user confirm the four manual steps and never scores before then. */

const studioPlan = applyPlanCommand(createBlankPlan('Studio'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4000,
  h_mm: 4000,
  name: 'Room',
  room_type: 'bedroom',
});

const uploadedPlan = applyPlanCommand(createBlankPlan('Upload'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4000,
  h_mm: 4000,
  name: 'Room',
  room_type: 'bedroom',
  source: 'extracted',
});

describe('planNeedsCapture / initialCaptureState (SI-003)', () => {
  it('flags an uploaded (extracted) plan and not a Studio plan', () => {
    expect(planNeedsCapture(uploadedPlan)).toBe(true);
    expect(planNeedsCapture(studioPlan)).toBe(false);
  });

  it('starts a Studio plan confirmed and an uploaded plan unconfirmed', () => {
    expect(initialCaptureState(studioPlan).scaleSet).toBe(true);
    const up = initialCaptureState(uploadedPlan);
    expect(up.scaleSet).toBe(false);
    expect(up.boundariesConfirmed).toBe(false);
  });
});

let host: HTMLElement | null = null;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});
function render(node: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

describe('SpatialCaptureConfirm (SI-003)', () => {
  const unconfirmed: CaptureState = {
    scaleSet: false,
    boundariesConfirmed: false,
    roomTypesConfirmed: false,
    entranceConfirmed: false,
  };

  it('lists the requirements and toggles a manual confirmation', () => {
    const onChange = vi.fn();
    const el = render(
      <SpatialCaptureConfirm scene={uploadedPlan} state={unconfirmed} onChange={onChange} />,
    );
    expect(el.querySelectorAll('[data-testid="si-capture-req"]').length).toBeGreaterThanOrEqual(5);
    const box = el.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    act(() => {
      box.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalled();
  });
});
