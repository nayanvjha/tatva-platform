// @vitest-environment jsdom
import {
  REVISION_REASON_CONSENT_WORDS,
  REVISION_REASON_LABELS,
  REVISION_REASON_SKIP,
  REVISION_REASON_THANKS,
} from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';

/**
 * AI3-12: after a professional saves canvas version 2 or later, the Versions panel asks once why it
 * changed (one click or Skip). Every id here is a TEST FIXTURE.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DOC = '11111111-1111-4111-8111-111111111111';
const client = vi.hoisted(() => ({
  listVersions: vi.fn(),
  saveVersion: vi.fn(),
  restoreVersion: vi.fn(),
  saveRevisionReason: vi.fn(),
  readActsAsProfessional: vi.fn(),
}));
vi.mock('./canvas-client', () => client);

import { VersionsPanel } from './VersionsPanel';

const version = (number: number) => ({
  number,
  label: null,
  element_count: 3,
  made_by_name: 'Test',
  restored_from: null,
  created_at: '2026-12-02T00:00:00.000Z',
});

let host: HTMLDivElement;
let root: Root;
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;

async function renderPanel(askReasons: boolean) {
  act(() => {
    root.render(
      <VersionsPanel
        docId={DOC}
        canEdit
        askReasons={askReasons}
        onRestored={() => undefined}
        onClose={() => undefined}
      />,
    );
  });
  await flush();
}
async function save() {
  act(() => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true }));
  });
  await flush();
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  client.listVersions.mockResolvedValue({ ok: true, data: { data: [] } });
  client.saveVersion.mockResolvedValue({ ok: true, data: version(2) });
  client.saveRevisionReason.mockResolvedValue({ ok: true, data: {} });
  client.readActsAsProfessional.mockResolvedValue(true);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

describe('AI3-12 revision reason picker on the web canvas', () => {
  it('asks a professional after version 2, one click sends once and thanks, and passes axe', async () => {
    await renderPanel(true);
    await save();
    expect(host.textContent).toContain(REVISION_REASON_CONSENT_WORDS);
    for (const label of Object.values(REVISION_REASON_LABELS)) expect(button(label)).toBeTruthy();
    expect(await seriousViolations(host)).toEqual([]);
    act(() => {
      button(REVISION_REASON_LABELS.client_request).click();
    });
    await flush();
    expect(client.saveRevisionReason).toHaveBeenCalledTimes(1);
    expect(client.saveRevisionReason).toHaveBeenCalledWith(DOC, 2, 'client_request');
    expect(host.textContent).toContain(REVISION_REASON_THANKS);
  });

  it('Skip sends nothing', async () => {
    await renderPanel(true);
    await save();
    act(() => {
      button(REVISION_REASON_SKIP).click();
    });
    expect(client.saveRevisionReason).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="revision-reason-picker"]')).toBeNull();
  });

  it('does not ask while the switch is off, for version 1, or for a homeowner', async () => {
    await renderPanel(false);
    await save();
    expect(host.querySelector('[data-testid="revision-reason-picker"]')).toBeNull();
    expect(client.readActsAsProfessional).not.toHaveBeenCalled();

    act(() => root.unmount());
    root = createRoot(host);
    client.saveVersion.mockResolvedValue({ ok: true, data: version(1) });
    await renderPanel(true);
    await save();
    expect(host.querySelector('[data-testid="revision-reason-picker"]')).toBeNull();

    act(() => root.unmount());
    root = createRoot(host);
    client.saveVersion.mockResolvedValue({ ok: true, data: version(3) });
    client.readActsAsProfessional.mockResolvedValue(false);
    await renderPanel(true);
    await save();
    expect(host.querySelector('[data-testid="revision-reason-picker"]')).toBeNull();
  });
});
