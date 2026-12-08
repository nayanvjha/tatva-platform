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
  startRoomImage: vi.fn(),
  listRoomImages: vi.fn(),
  cancelRoomImage: vi.fn(),
  planFromBoard: vi.fn(),
}));
vi.mock('./canvas-client', () => client);

import { BoardBriefPanel, BRIEF_WORDS, PLAN_WORDS, ROOM_WORDS } from './BoardBriefPanel';

let host: HTMLDivElement;
let root: Root;
const highlighted: string[][] = [];

const placed: unknown[] = [];
async function show(canEdit = true, roomImage = false, planThis = false) {
  await act(async () => {
    root.render(
      <BoardBriefPanel
        docId={DOC}
        canEdit={canEdit}
        roomImage={roomImage}
        planThis={planThis}
        pollMs={1}
        place={(b) => {
          placed.push(b);
          return Promise.resolve(true);
        }}
        where={() => ({ x: 100, y: 50 })}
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
  placed.length = 0;
  client.listBoardBriefs.mockResolvedValue({ ok: true, status: 200, data: { items: [] } });
  client.listRoomImages.mockResolvedValue({ ok: true, status: 200, data: { items: [] } });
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

const ROOM_RUN = '55555555-5555-4555-8555-555555555555';
const OUT = '66666666-6666-4666-8666-666666666666';
const room = (o: Record<string, unknown> = {}) => ({
  run_id: ROOM_RUN,
  status: 'done',
  error_code: null,
  mode: 'text',
  brief_run_id: RUN,
  brief_version: 3,
  element_ids: [A, B],
  picture_ids: [],
  words_only_ids: [A],
  notes: [],
  outputs: [{ output_id: OUT, file_id: OUT, placed: false, copied_reference: false }],
  mine: true,
  created_at: '2026-12-01T10:00:00.000Z',
  ...o,
});
const wait = async (n = 5) => {
  for (let i = 0; i < n; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
};

describe('BoardBriefPanel: Show me this room (W2.03)', () => {
  const approved = () =>
    client.listBoardBriefs.mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [brief({ state: 'approved', version: 3 })] },
    });

  it('is hidden when the image switch is off', async () => {
    approved();
    await show(true, false);
    expect(host.querySelector('[data-testid="room-show"]')).toBeNull();
  });

  it('lists the inputs, leaves an item out, starts once and places the finished picture', async () => {
    approved();
    client.startRoomImage.mockResolvedValue({
      ok: true,
      status: 200,
      data: { run_id: ROOM_RUN, mode: 'text', replayed: false },
    });
    await show(true, true);
    expect(host.textContent).toContain('Brief version 3');
    expect(host.textContent).toContain(ROOM_WORDS.wordsOnly(1));
    const leave = [...host.querySelectorAll('[data-testid="room-section"] button')].find(
      (b) => b.textContent === 'Leave out',
    )!;
    await click(leave);
    // MVP-T9: the first read is held until the waiting state has been checked, so a fast 1 ms poll
    // cannot move the panel on before the assertion (CI run 47363558181, attempt 1).
    let releaseFirstPoll!: () => void;
    const firstPoll = new Promise<Awaited<ReturnType<typeof client.listRoomImages>>>((resolve) => {
      releaseFirstPoll = () =>
        resolve({
          ok: true,
          status: 200,
          data: { items: [room({ status: 'running', outputs: [] })] },
        });
    });
    client.listRoomImages
      .mockReturnValueOnce(firstPoll)
      .mockResolvedValue({ ok: true, status: 200, data: { items: [room()] } });
    await click(host.querySelector('[data-testid="room-show"]')!);
    expect(client.startRoomImage).toHaveBeenCalledTimes(1);
    expect(client.startRoomImage).toHaveBeenCalledWith(DOC, {
      brief_run_id: RUN,
      exclude_element_ids: [A],
    });
    expect(host.querySelector('[data-testid="room-status"]')!.textContent).toBe(ROOM_WORDS.waiting);
    await wait(2);
    expect(host.querySelector('[data-testid="room-status"]')!.textContent).toBe(ROOM_WORDS.waiting);
    releaseFirstPoll();
    await wait();
    expect(host.querySelector('[data-testid="room-status"]')!.textContent).toBe(ROOM_WORDS.done);
    expect(placed).toEqual([{ source: 'ai_output', output_id: OUT, x: 100, y: 50 }]);
    // The inputs sheet names the level and the items the picture came from.
    expect(host.querySelector('[data-testid="room-made"]')!.textContent).toContain(
      'Level 1: Visual idea only',
    );
    expect(host.textContent).toContain('Made from: Living room picture, Brass lamp');
  });

  it('says Not set up yet when the image route is off, and shows the copy warning', async () => {
    approved();
    client.startRoomImage.mockResolvedValue({
      ok: false,
      status: 404,
      code: 'FEATURE_OFF',
      details: {},
    });
    client.listRoomImages.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        items: [
          room({
            outputs: [{ output_id: OUT, file_id: OUT, placed: true, copied_reference: true }],
          }),
        ],
      },
    });
    await show(true, true);
    await click(host.querySelector('[data-testid="room-show"]')!);
    expect(host.querySelector('[data-testid="room-status"]')!.textContent).toBe(ROOM_WORDS.off);
    expect(host.textContent).toContain(ROOM_WORDS.copied);
    expect(placed).toEqual([]);
  });

  it('a viewer sees the pictures made but cannot start one', async () => {
    approved();
    client.listRoomImages.mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [room({ mine: false })] },
    });
    await show(false, true);
    expect(host.querySelector('[data-testid="room-show"]')).toBeNull();
    expect(host.querySelector('[data-testid="room-run"]')).not.toBeNull();
    expect(placed).toEqual([]);
  });
});

describe('BoardBriefPanel: Plan this (W2.04)', () => {
  const approved = () =>
    client.listBoardBriefs.mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [brief({ state: 'approved', version: 3 })] },
    });
  const type = async (id: string, value: string) => {
    const input = host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement;
    await act(async () => {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
      desc.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
  };

  it('asks for missing sizes with their reasons and makes no plan', async () => {
    approved();
    client.planFromBoard.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        status: 'needs_measurements',
        missing: [{ field: 'plot_width_mm', reason: 'The plot width is needed to fit the rooms.' }],
      },
    });
    await show(true, false, true);
    await click(host.querySelector('[data-testid="plan-start"]')!);
    expect(client.planFromBoard).toHaveBeenCalledWith(DOC, {
      brief_run_id: RUN,
      mode: 'whole_home',
    });
    expect(host.textContent).toContain(PLAN_WORDS.needs);
    expect(host.textContent).toContain('The plot width is needed to fit the rooms.');
    expect(host.textContent).not.toContain(PLAN_WORDS.open);
  });

  it('just one room sends the typed sizes and links to Plan Studio', async () => {
    approved();
    const PLAN = '77777777-7777-4777-8777-777777777777';
    client.planFromBoard.mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        status: 'ready',
        plan_id: PLAN,
        mode: 'one_room',
        placed: ['sofa_3seat'],
        left_out: [],
        assumed: [],
      },
    });
    await show(true, false, true);
    const one = host.querySelector('input[value="one_room"]') as HTMLInputElement;
    await click(one);
    await type('plan-room_length_mm', '3600');
    await type('plan-room_width_mm', '4200');
    await click(host.querySelector('[data-testid="plan-start"]')!);
    expect(client.planFromBoard).toHaveBeenCalledWith(DOC, {
      brief_run_id: RUN,
      mode: 'one_room',
      measurements: { room: { type: 'living', length_mm: 3600, width_mm: 4200 } },
    });
    const link = [...host.querySelectorAll('a')].find((a) => a.textContent === PLAN_WORDS.open)!;
    expect(link.getAttribute('href')).toBe(`/studio/plan?plan=${PLAN}`);
  });

  it('is hidden for a viewer and when Plan Studio is off', async () => {
    approved();
    await show(false, false, true);
    expect(host.querySelector('[data-testid="plan-section"]')).toBeNull();
    await show(true, false, false);
    expect(host.querySelector('[data-testid="plan-section"]')).toBeNull();
  });
});
