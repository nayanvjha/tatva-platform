// @vitest-environment jsdom
import { DEFAULT_BRIEF, generatePlansV2, PARKING_SIZE_NOTE } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { BriefWizard, PlanThumb } from './BriefWizard';

/** BF-044: parking and attached bathrooms in the wizard; the porch's open side in the thumbnail. */

describe('BF-044 wizard: parking and attached bathrooms', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
  });
  const button = (text: string) =>
    [...host!.querySelectorAll('button')].find(
      (x) => x.textContent === text || x.getAttribute('aria-label') === text,
    );
  const click = (text: string) => {
    const b = button(text);
    if (!b) throw new Error(`No button ${text}`);
    act(() => b.click());
  };
  const open = () => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(<BriefWizard onCancel={() => {}} onDone={() => {}} />));
    click('Next'); // Describe
    click('Next'); // Home
  };

  it('offers None, 1 car and 2 cars with the cited size note in feet', () => {
    open();
    expect(host!.textContent).toContain('Parking');
    expect(button('None')!.getAttribute('aria-pressed')).toBe('true');
    click('Parking for 1 car');
    expect(button('Parking for 1 car')!.getAttribute('aria-pressed')).toBe('true');
    expect(host!.textContent).toContain('about 9 ft by 18 ft');
    expect(host!.textContent).toContain(PARKING_SIZE_NOTE);
    expect(host!.textContent).not.toMatch(/approved/i);
    click('Parking for 2 cars');
    expect(host!.textContent).toContain('about 18 ft by 18 ft');
    click('None');
    expect(host!.textContent).not.toContain(PARKING_SIZE_NOTE);
  });

  it('has an attached bathrooms stepper, refusing more than the bathrooms in plain words', () => {
    open();
    expect(host!.textContent).toContain('Attached bathrooms');
    click('More attached bathrooms');
    expect(host!.textContent).toContain('the elders');
    // Fewer bathrooms than attached: the contract's words show next to the stepper.
    click('Fewer bathrooms');
    click('Fewer bathrooms');
    const alert = host!.querySelector('[role="alert"]');
    expect(alert?.textContent).toMatch(/Attached bathrooms cannot be more than/);
    expect(button('Next')!.disabled).toBe(true);
  });

  it('shows the elders hint on the People step', () => {
    open();
    click('Next'); // Rooms
    click('Elders at home');
    expect(host!.textContent).toContain("Tatva puts an Elders' bedroom on the ground floor");
  });
});

describe('BF-044 thumbnail: the car porch open side', () => {
  it('draws the porch road side as a dashed line', () => {
    const res = generatePlansV2({
      brief: { ...DEFAULT_BRIEF, plot_width_mm: 12_000, plot_depth_mm: 16_000, parking_cars: 1 },
      site: null,
    });
    if (!res.ok) throw new Error(res.reason);
    const html = renderToStaticMarkup(<PlanThumb scene={res.variants[0]!.scene} label="A" />);
    expect(html).toContain('data-porch-open-side');
    expect(html).toContain('Car porch');
  });
});
