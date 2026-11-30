import { describe, expect, it } from 'vitest';
import { RIGHTS_ROWS, rightsWords, SUPPLIER_ASSET_STATE_LABEL } from './design-assets-model';

describe('design assets model (Scenario 2 W0.06)', () => {
  it('reads every right as Yes or No in words, defaulting to No', () => {
    const words = rightsWords({
      display: true,
      download: false,
      commercial: true,
      edit_or_transform: false,
      redistribution: false,
      ai_use: false,
      ai_training: false,
      current: true,
      attribution_text: null,
      rights_ref: null,
    });
    expect(words).toEqual([
      { label: 'Display', value: 'Yes' },
      { label: 'Download', value: 'No' },
      { label: 'Commercial use', value: 'Yes' },
      { label: 'Edit or transform', value: 'No' },
      { label: 'Redistribution', value: 'No' },
      { label: 'Tatva AI use', value: 'No' },
      { label: 'Tatva AI training', value: 'No' },
      { label: 'In force today', value: 'Yes' },
    ]);
    expect(RIGHTS_ROWS.every(([, l]) => !/\bAI\b/.test(l) || l.startsWith('Tatva AI'))).toBe(true);
  });

  it('uses the spec words for a supplier upload', () => {
    expect(Object.values(SUPPLIER_ASSET_STATE_LABEL)).toEqual([
      'Uploading',
      'Checking the model',
      'Ready',
      'Rejected',
    ]);
  });
});
