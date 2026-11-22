// @vitest-environment jsdom
import type { SpatialIndex } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { SpatialIndexPanel } from './SpatialIndexPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** SI-002: the read-only index panel shows the overall, band, assessed pillars with their reason,
 * the pending pillars, and the honest "not a professional assessment" line. */

const index: SpatialIndex = {
  schema: 'spatial-index-1',
  overall: 6.4,
  band: 'workable',
  pillars: [
    {
      key: 'light_solar',
      label: 'Light and solar',
      status: 'assessed',
      value: 7.2,
      method: 'estimated',
      confidence: 'medium',
      reason: 'Most rooms with an outside wall get a few hours of direct sun.',
      provenance: 'tatva_assumption',
      weight: 18,
      needsProfessionalReview: false,
    },
    {
      key: 'furniture_storage',
      label: 'Furniture and storage',
      status: 'pending',
      value: null,
      method: 'measured',
      confidence: 'low',
      reason: 'Assessed once furniture is placed.',
      provenance: 'tatva_assumption',
      weight: 10,
      needsProfessionalReview: false,
    },
  ],
  rooms: [],
  floors: [],
  weights: { light_solar: 18 },
  notes: ['vastu_off'],
  uncalibrated: true,
  assessmentWordingAllowed: false,
  modelVersion: 'si-002-index-1',
};

let root: Root | null = null;
let host: HTMLElement;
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

describe('SpatialIndexPanel', () => {
  it('shows the overall, band and the honest caveat', () => {
    const el = render(<SpatialIndexPanel index={index} />);
    expect(el.querySelector('[data-testid="si-overall"]')?.textContent).toBe('6.4');
    expect(el.textContent).toContain('Workable');
    expect(el.textContent).toContain('Not a professional assessment');
  });

  it('lists the assessed pillar with its reason and method', () => {
    const el = render(<SpatialIndexPanel index={index} />);
    expect(el.textContent).toContain('Light and solar');
    expect(el.textContent).toContain('estimated');
    expect(el.textContent).toContain('Most rooms with an outside wall');
  });

  it('shows pending pillars under "Not yet assessed", never faked', () => {
    const el = render(<SpatialIndexPanel index={index} />);
    expect(el.textContent).toContain('Not yet assessed');
    expect(el.textContent).toContain('Furniture and storage');
  });

  it('shows the Vastu-off note', () => {
    const el = render(<SpatialIndexPanel index={index} />);
    expect(el.textContent).toContain('Vastu is off');
  });
});
