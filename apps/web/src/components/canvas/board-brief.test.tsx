// @vitest-environment jsdom
import type { BoardBrief } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Scenario 2 W2.02: the board brief panel (source chips, keep and remove, approve, use, states). */
const DOC = '11111111-1111-4111-8111-111111111111';
const RUN = '22222222-2222-4222-8222-222222222222';
const A = '33333333-3333-4333-8333-333333333333';
const B = '44444444-4444-4444-8444-444444444444';

const brief = (o: Partial<BoardBrief> = {}): BoardBrief => ({
  run_id: RUN,
  document_id: DOC,
  state: 'draft',
  fields: [
    {
      id: 'f1',
      kind: 'style',
      text: 'Warm modern',
      hex: null,
      style_id: null,
      source_ids: [A, B],
      kept: true,
    },
    {
      id: 'f2',
      kind: 'material',
      text: 'Brass',
      hex: null,
      style_id: null,
      source_ids: [B],
      kept: true,
    },
  ],
  words_only_ids: [A],
  used: false,
  version: 1,
  ...o,
});

const client = vi.hoisted(() => ({
  listBoardBriefs: vi.fn(),
  interpretBoard: vi.fn(),
  patchBoardBrief: vi.fn(),
}));
vi.mock('./canvas-client', () => client);

import { BoardBriefPanel, BRIEF_WORDS } from './BoardBriefPanel';

let host: HTMLDivElement;
let root: Root;
const highlighted: string[][] = [];

async function show(canEdit = true) {
  await act(async () => {
    root.render(
      <BoardBriefPanel
        docId={DOC}
        canEdit={canEdit}
        names={
          new Map([
            [A, 'Living room picture'],
            [B, 'Brass lamp'],
          ])
        }
        onHighlight={(ids) => highlighted.push(ids)}
        onClose={() => undefined}
      />,
    );
    await Promise.resolve();
  });
}
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLButtonElement;
const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).click();
    await Promise.resolve();
  });
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  highlighted.length = 0;
  client.listBoardBriefs.mockResolvedValue({ ok: true, status: 200, data: { items: [] } });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

describe('BoardBriefPanel', () => {
  it('makes a brief; a source chip names its item and highlights the items on the canvas', async () => {
    client.interpretBoard.mockResolvedValue({
      ok: true,
      status: 200,
      data: { run_id: RUN, status: 'done', brief: brief() },
    });
    await show();
    expect(host.textContent).toContain(BRIEF_WORDS.none);
    await click(host.querySelector('[data-testid="brief-make"]')!);
    expect(host.textContent).toContain('Warm modern');
    expect(host.textContent).toContain(BRIEF_WORDS.wordsOnly(1));
    const chip = host.querySelector('[data-testid="brief-source"]')!;
    expect(chip.getAttribute('aria-label')).toBe('Show the item it came from: Living room picture');
    await click(chip);
    expect(highlighted).toEqual([[A, B]]);
  });

  it('remove sends the version seen; approve then use', async () => {
    client.listBoardBriefs.mockResolvedValue({ ok: true, status: 200, data: { items: [brief()] } });
    const removed = brief({
      state: 'edited',
      version: 2,
      fields: brief().fields.map((f) => (f.id === 'f2' ? { ...f, kept: false } : f)),
    });
    client.patchBoardBrief
      .mockResolvedValueOnce({ ok: true, status: 200, data: removed })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { ...removed, state: 'approved', version: 3 },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { ...removed, state: 'approved', version: 3, used: true },
      });
    await show();
    await click(host.querySelectorAll('li')[1]!.querySelector('button:not([data-testid])')!);
    expect(client.patchBoardBrief).toHaveBeenLastCalledWith(DOC, RUN, {
      fields: [{ id: 'f2', kept: false }],
      version: 1,
    });
    await click(host.querySelector('[data-testid="brief-approve"]')!);
    expect(client.patchBoardBrief).toHaveBeenLastCalledWith(DOC, RUN, {
      approve: true,
      version: 2,
    });
    expect(host.textContent).toContain(BRIEF_WORDS.approved);
    expect(button('Remove')).toBeUndefined();
    await click(host.querySelector('[data-testid="brief-use"]')!);
    expect(client.patchBoardBrief).toHaveBeenLastCalledWith(DOC, RUN, { use: true, version: 3 });
    expect(host.textContent).toContain(BRIEF_WORDS.used);
  });

  it('says Not set up yet when the switch is off, and Try again when the provider fails', async () => {
    client.interpretBoard.mockResolvedValueOnce({
      ok: false,
      status: 503,
      code: 'AI_DISABLED',
      details: { reason: 'capability_off' },
    });
    await show();
    await click(host.querySelector('[data-testid="brief-make"]')!);
    expect(host.textContent).toContain(BRIEF_WORDS.off);
    client.interpretBoard.mockResolvedValueOnce({
      ok: false,
      status: 503,
      code: 'AI_DISABLED',
      details: { reason: 'provider_unavailable' },
    });
    await click(host.querySelector('[data-testid="brief-make"]')!);
    expect(host.textContent).toContain(BRIEF_WORDS.failed);
  });

  it('a viewer cannot make, keep, remove or approve', async () => {
    client.listBoardBriefs.mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [brief({ state: 'approved', version: 3 })] },
    });
    await show(false);
    expect(host.querySelector('[data-testid="brief-make"]')).toBeNull();
    expect(host.querySelector('[data-testid="brief-approve"]')).toBeNull();
    expect(host.querySelector('[data-testid="brief-use"]')).toBeNull();
    expect(button('Remove')).toBeUndefined();
    expect(host.textContent).toContain('Warm modern');
  });
});
