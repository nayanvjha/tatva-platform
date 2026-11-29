// @vitest-environment jsdom
import type { SpatialIndex, SpatialRescore } from '@tatva/contracts';
import {
  assembleSnapshotReport,
  createBlankPlan,
  recommendationsForIndex,
  selectFindings,
} from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpatialFindingsPanel } from './SpatialFindingsPanel';
import { SpatialRecommendationsPanel } from './SpatialRecommendationsPanel';
import { SpatialReportView } from './SpatialReportView';
import { SpatialRescorePanel } from './SpatialRescorePanel';
import { SpatialSection } from './SpatialSection';
import { SpatialSimulationPanel } from './SpatialSimulationPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * SI-004/005/006: the read-only findings, recommendations and Snapshot report panels, and the
 * composed Spatial section's per-flag gating. The engine selects the findings, recommendations and
 * report (deterministic, no model); the panels only render them honestly.
 */

// A minimal index with one low-scoring assessed pillar (yields findings and recommendations) and one
// pending pillar (never faked). Enough to drive the real engine selectors.
const index: SpatialIndex = {
  schema: 'spatial-index-1',
  overall: 4.2,
  band: 'compromised',
  pillars: [
    {
      key: 'light_solar',
      label: 'Light and solar',
      status: 'assessed',
      value: 3,
      method: 'estimated',
      confidence: 'medium',
      reason: 'Few rooms get much direct sun on this plan.',
      provenance: 'tatva_assumption',
      weight: 18,
      needsProfessionalReview: false,
    },
    {
      key: 'circulation_access',
      label: 'Circulation and access',
      status: 'assessed',
      value: 3.5,
      method: 'measured',
      confidence: 'high',
      reason: 'Some rooms are only reached through another room.',
      provenance: 'standard',
      weight: 14,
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
  weights: { light_solar: 18, circulation_access: 14, furniture_storage: 10 },
  notes: [],
  uncalibrated: true,
  assessmentWordingAllowed: false,
  modelVersion: '1',
};

const findings = selectFindings(index);
const recommendations = recommendationsForIndex(index);
const report = assembleSnapshotReport(index, {
  planTitle: 'Test plan',
  generatedAt: '2026-11-23T00:00:00.000Z',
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

describe('SpatialFindingsPanel (SI-004)', () => {
  it('lists the findings the engine selected, with the honest caveat', () => {
    const el = render(<SpatialFindingsPanel findings={findings} />);
    expect(findings.length).toBeGreaterThan(0);
    expect(el.querySelectorAll('[data-testid="si-finding"]').length).toBe(findings.length);
    expect(el.textContent).toContain('Not a professional assessment');
  });

  it('shows an empty state when there are no findings', () => {
    const el = render(<SpatialFindingsPanel findings={[]} />);
    expect(el.textContent).toContain('Nothing stands out');
  });

  it('offers "Show on plan" only when a handler is given', () => {
    const roomFinding = { ...findings[0]!, roomId: 'room-1', roomName: 'Kitchen', levelId: 'l1' };
    const onShow = vi.fn();
    const el = render(<SpatialFindingsPanel findings={[roomFinding]} onShowOnPlan={onShow} />);
    const btn = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Show on plan'),
    );
    expect(btn).toBeTruthy();
    act(() => {
      btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onShow).toHaveBeenCalledWith('room-1', 'l1');
  });

  it('offers a findings-on-plan toggle when there are room findings (SI-004 overlay)', () => {
    const roomFinding = { ...findings[0]!, roomId: 'room-1', roomName: 'Kitchen', levelId: 'l1' };
    const onToggle = vi.fn();
    const el = render(
      <SpatialFindingsPanel
        findings={[roomFinding]}
        showOnPlan={false}
        onToggleShowOnPlan={onToggle}
      />,
    );
    const toggle = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Show findings on the plan'),
    );
    expect(toggle).toBeTruthy();
    act(() => {
      toggle?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onToggle).toHaveBeenCalled();
  });

  it('hides the overlay toggle when no finding has a room', () => {
    const planFinding = { ...findings[0]!, roomId: null, scope: 'plan' as const };
    const el = render(
      <SpatialFindingsPanel findings={[planFinding]} onToggleShowOnPlan={() => {}} />,
    );
    expect(
      [...el.querySelectorAll('button')].some((b) =>
        b.textContent?.includes('Show findings on the plan'),
      ),
    ).toBe(false);
  });
});

describe('SpatialRecommendationsPanel (SI-005)', () => {
  it('renders the recommendations with the "nothing changes on its own" note', () => {
    const el = render(<SpatialRecommendationsPanel recommendations={recommendations} />);
    expect(recommendations.length).toBeGreaterThan(0);
    expect(el.querySelectorAll('[data-testid="si-recommendation"]').length).toBe(
      recommendations.length,
    );
    expect(el.textContent).toContain('make the change in the editor');
  });

  it('shows an empty state with no recommendations', () => {
    const el = render(<SpatialRecommendationsPanel recommendations={[]} />);
    expect(el.textContent).toContain('No changes to suggest yet');
  });
});

describe('SpatialReportView (SI-006)', () => {
  it('shows the overall, the limitations note, and a Download PDF button', () => {
    const el = render(<SpatialReportView report={report} />);
    expect(el.querySelector('[data-testid="si-report-overall"]')?.textContent).toBe('4.2');
    expect(el.textContent).toContain('not a professional assessment');
    expect(
      [...el.querySelectorAll('button')].some((b) => b.textContent?.includes('Download PDF')),
    ).toBe(true);
  });
});

describe('SpatialRescorePanel (SI-005)', () => {
  const rescore: SpatialRescore = {
    overallBefore: 4.2,
    overallAfter: 5.1,
    overallDelta: 0.9,
    bandBefore: 'compromised',
    bandAfter: 'workable',
    pillars: [
      { key: 'light_solar', before: 3, after: 4.2, delta: 1.2 },
      { key: 'circulation_access', before: 3.5, after: 3.5, delta: 0 },
      { key: 'furniture_storage', before: null, after: null, delta: null },
    ],
  };

  it('shows the new overall, the signed delta and only the pillars that moved', () => {
    const el = render(<SpatialRescorePanel rescore={rescore} />);
    expect(el.querySelector('[data-testid="si-rescore-overall"]')?.textContent).toBe('5.1');
    expect(el.textContent).toContain('+0.9 overall');
    const pillars = el.querySelectorAll('[data-testid="si-rescore-pillar"]');
    expect(pillars).toHaveLength(1);
    expect(pillars[0]?.textContent).toContain('Light and solar');
    expect(pillars[0]?.textContent).toContain('+1.2');
  });

  it('says so when nothing moved', () => {
    const flat: SpatialRescore = {
      ...rescore,
      overallDelta: 0,
      pillars: [{ key: 'light_solar', before: 4, after: 4, delta: 0 }],
    };
    const el = render(<SpatialRescorePanel rescore={flat} />);
    expect(el.textContent).toContain('No change to the scored pillars');
  });
});

describe('SpatialSimulationPanel (SI-007)', () => {
  it('switches layers and disables sun when it cannot be estimated', () => {
    const onLayer = vi.fn();
    const el = render(
      <SpatialSimulationPanel
        layer="off"
        onLayer={onLayer}
        hour={0}
        onHour={() => {}}
        hourLabels={['5:00', '5:30']}
        sunAvailable={false}
      />,
    );
    const sun = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Sunlight')!;
    expect(sun.disabled).toBe(true);
    const routes = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Routes')!;
    act(() => {
      routes.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onLayer).toHaveBeenCalledWith('heatmap');
  });

  it('shows the sun slider only on the sun layer when available', () => {
    const onHour = vi.fn();
    const el = render(
      <SpatialSimulationPanel
        layer="sun"
        onLayer={() => {}}
        hour={0}
        onHour={onHour}
        hourLabels={['5:00', '5:30', '6:00']}
        sunAvailable={true}
      />,
    );
    const slider = el.querySelector<HTMLInputElement>('input[type="range"]');
    expect(slider).not.toBeNull();
    expect(el.textContent).toContain('5:00');
  });
});

describe('SpatialSection gating', () => {
  const scene = createBlankPlan('Test');

  it('renders nothing when every flag is off', () => {
    const el = render(
      <SpatialSection
        scene={scene}
        flags={{
          index: false,
          findings: false,
          recommendations: false,
          report: false,
          simulation: false,
          capture: false,
        }}
        planTitle="Test"
      />,
    );
    expect(el.querySelector('[data-testid="spatial-section"]')).toBeNull();
  });

  it('shows the index panel when the index flag is on', () => {
    const el = render(
      <SpatialSection
        scene={scene}
        flags={{
          index: true,
          findings: false,
          recommendations: false,
          report: false,
          simulation: false,
          capture: false,
        }}
        planTitle="Test"
      />,
    );
    expect(el.querySelector('[data-testid="spatial-section"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="si-overall"]')).not.toBeNull();
  });
});
