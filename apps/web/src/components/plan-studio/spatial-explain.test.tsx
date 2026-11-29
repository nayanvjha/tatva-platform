// @vitest-environment jsdom
import {
  SPATIAL_EXPLAIN_CAVEAT,
  type SpatialExplainResult,
  type SpatialFinding,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { explainSpatialFindingRemote } from './spatial-explain-client';
import { SpatialFindingsPanel } from './SpatialFindingsPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** SI-008 (web): "Explain in plain words" asks the server and shows who worded it, with the caveat. */

const finding: SpatialFinding = {
  id: 'finding-light_solar',
  pillar: 'light_solar',
  severity: 'improvement',
  colour: 'amber',
  icon: 'wrench',
  scope: 'plan',
  roomId: null,
  roomName: null,
  levelId: null,
  statement: 'Light and solar: room to improve.',
  method: 'estimated',
  confidence: 'medium',
  reason: 'Few rooms get much direct sun.',
  needsProfessionalReview: false,
  priority: 50,
};
const result = (reader: 'rules' | 'model'): SpatialExplainResult => ({
  finding,
  explanation:
    reader === 'model' ? 'Not many rooms catch the sun yet.' : 'Light and solar: room to improve.',
  reader,
  fallbackReason: reader === 'model' ? null : 'ai_off',
  caveat: SPATIAL_EXPLAIN_CAVEAT,
  uncalibrated: true,
  assessmentWordingAllowed: false,
});

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});
function render(node: React.ReactElement) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}
async function clickExplain(el: HTMLElement) {
  const btn = [...el.querySelectorAll('button')].find(
    (b) => b.textContent === 'Explain in plain words',
  );
  await act(async () => {
    btn!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await Promise.resolve();
  });
}

describe('Explain in plain words (SI-008)', () => {
  it('shows no Explain button without a handler (a plan kept only in this browser)', () => {
    const el = render(<SpatialFindingsPanel findings={[finding]} />);
    expect(el.textContent).not.toContain('Explain in plain words');
  });

  it('shows a model wording labelled as Tatva AI, with the numbers credited to Tatva and the caveat', async () => {
    const el = render(
      <SpatialFindingsPanel
        findings={[finding]}
        onExplain={() => Promise.resolve(result('model'))}
      />,
    );
    await clickExplain(el);
    const box = el.querySelector('[data-testid="si-explanation"]');
    expect(box?.textContent).toContain('Not many rooms catch the sun yet.');
    expect(box?.textContent).toContain('Worded by a Tatva AI model');
    expect(box?.textContent).toContain(SPATIAL_EXPLAIN_CAVEAT);
  });

  it("labels the engine's own template as Tatva's", async () => {
    const el = render(
      <SpatialFindingsPanel
        findings={[finding]}
        onExplain={() => Promise.resolve(result('rules'))}
      />,
    );
    await clickExplain(el);
    expect(el.querySelector('[data-testid="si-explanation"]')?.textContent).toContain(
      "Tatva's own explanation.",
    );
  });

  it('says so quietly when the server could not be reached', async () => {
    const el = render(
      <SpatialFindingsPanel findings={[finding]} onExplain={() => Promise.resolve(null)} />,
    );
    await clickExplain(el);
    expect(el.textContent).toContain('Could not explain this just now');
  });

  it('the client posts the finding id to the plan route', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetcher = ((url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify(result('rules')), { status: 200 }));
    }) as unknown as typeof fetch;
    const r = await explainSpatialFindingRemote('plan-1', finding.id, fetcher);
    expect(r?.reader).toBe('rules');
    expect(calls[0]?.url).toBe('/api/v1/plans/plan-1/spatial-explain');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ findingId: finding.id });
  });
});
