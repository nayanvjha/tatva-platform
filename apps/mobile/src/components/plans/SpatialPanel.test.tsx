import type { SpatialIndex } from '@tatva/contracts';
import { render, screen } from '@testing-library/react-native';
import { SpatialPanel } from './SpatialPanel';

/**
 * SI (mobile): the read-only Spatial panel shows the server index's overall, band and pillars, the
 * honest caveat, and the findings/recommendations derived on-device. Never a professional
 * assessment. The server fetch and the features are mocked.
 */

const mockIndex: SpatialIndex = {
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
  weights: { light_solar: 18, furniture_storage: 10 },
  notes: [],
  uncalibrated: true,
  assessmentWordingAllowed: false,
  modelVersion: '1',
};

jest.mock('@/lib/design', () => ({
  useLoad: () => ({ data: mockIndex, error: null, reload: () => {} }),
}));
jest.mock('@/lib/features', () => ({
  useFeatures: () => ({}),
  featureOn: () => true,
}));
jest.mock('@/lib/plans', () => ({
  plansApi: { spatialIndex: jest.fn() },
}));

describe('SpatialPanel (mobile SI)', () => {
  it('shows the overall, band, caveat and an assessed pillar', () => {
    render(<SpatialPanel planId="plan-1" />);
    expect(screen.getByText('4.2')).toBeTruthy();
    expect(screen.getByText('Compromised')).toBeTruthy();
    expect(screen.getByText(/Not a professional assessment/)).toBeTruthy();
    expect(screen.getByText('Light and solar')).toBeTruthy();
  });

  it('shows the findings derived on-device and the not-yet-assessed pillar', () => {
    render(<SpatialPanel planId="plan-1" />);
    expect(screen.getByTestId('spatial-findings')).toBeTruthy();
    expect(screen.getByText('Not yet assessed')).toBeTruthy();
    expect(screen.getByText('Furniture and storage')).toBeTruthy();
  });
});
