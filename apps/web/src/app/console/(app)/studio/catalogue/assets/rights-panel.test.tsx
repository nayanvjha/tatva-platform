// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { RightsPanel } from './RightsPanel';

/** Scenario 2 W0.06: the console's one rights panel reads every right as Yes or No in words. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('RightsPanel', () => {
  it('lists each right as a labelled yes or no, with the attribution', () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() =>
      root.render(
        <RightsPanel
          title="TEST FIXTURE purchased bundle"
          rights={{
            display: false,
            download: false,
            commercial: false,
            edit_or_transform: false,
            redistribution: false,
            ai_use: false,
            ai_training: false,
            current: true,
            attribution_text: null,
            rights_ref: 'licence:00000000-0000-4000-8000-000000000001',
          }}
        />,
      ),
    );
    const dl = host.querySelector('dl')!;
    expect(dl.getAttribute('aria-label')).toBe('Rights for TEST FIXTURE purchased bundle');
    const pairs = [...dl.querySelectorAll('div')].map(
      (d) => `${d.querySelector('dt')!.textContent}: ${d.querySelector('dd')!.textContent}`,
    );
    expect(pairs).toEqual([
      'Display: No',
      'Download: No',
      'Commercial use: No',
      'Edit or transform: No',
      'Redistribution: No',
      'Tatva AI use: No',
      'Tatva AI training: No',
      'In force today: Yes',
      'Attribution: None recorded',
    ]);
    act(() => root.unmount());
  });
});
