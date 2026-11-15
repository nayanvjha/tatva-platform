// @vitest-environment jsdom
import { applyPlanCommand, proposedVastuRules } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VastuSettings } from './VastuSettings';
import { vastuTestPlan } from './vastu-test-utils';

/** BF-193 requirement 10: Advanced Vastu settings. */

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
});
function mount(props: Partial<Parameters<typeof VastuSettings>[0]> = {}) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <VastuSettings
        settings={{ vastu_mode: 'follow' }}
        onPreferences={() => {}}
        showZones={false}
        onShowZones={() => {}}
        zonesAvailable
        {...props}
      />,
    ),
  );
}
const switchFor = (name: string) =>
  [...host.querySelectorAll('label')]
    .find((l) => (l.textContent ?? '').includes(name))!
    .querySelector('input')!;

describe('VastuSettings', () => {
  it('the tradition is one choice, disabled with the reason (SD-13 open)', () => {
    mount();
    const select = host.querySelector('select')!;
    expect(select.disabled).toBe(true);
    expect(select.options).toHaveLength(1);
    expect(host.textContent).toContain('More traditions after Tatva chooses its sources');
  });

  it('a switch writes vastu_preferences; set_vastu stores them on the brief', () => {
    const onPreferences = vi.fn();
    mount({ onPreferences });
    act(() => switchFor('Master bedroom in the south-west').click());
    const ids = onPreferences.mock.calls[0]![0] as string[];
    expect(ids).toEqual(['VR-ROOM-05', 'VR-ROOM-07']);
    const plan = applyPlanCommand(vastuTestPlan(), { type: 'set_vastu', vastu_preferences: ids });
    expect(plan.brief!.vastu_preferences).toEqual(ids);
  });

  it('the proposed rules are listed read-only', () => {
    mount();
    const list = host.querySelector('[data-testid="vastu-proposed"]')!;
    expect(list.querySelectorAll('li')).toHaveLength(proposedVastuRules().length);
    expect(list.querySelector('input, button, select')).toBeNull();
    expect(list.textContent).toContain('Proposed, not yet in use.');
  });

  it('the zone switch is off by default, and unavailable without a direction', () => {
    const onShowZones = vi.fn();
    mount({ onShowZones });
    const z = switchFor('Show Vastu zones on the plan');
    expect(z.checked).toBe(false);
    act(() => z.click());
    expect(onShowZones).toHaveBeenCalledWith(true);
    act(() => root?.unmount());
    host.remove();
    mount({ zonesAvailable: false });
    expect(switchFor('Show Vastu zones on the plan').disabled).toBe(true);
    expect(host.textContent).toContain('Vastu zones need a direction.');
  });
});
