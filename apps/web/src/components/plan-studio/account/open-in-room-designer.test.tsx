// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenInRoomDesigner } from './OpenInRoomDesigner';
import { ROOM_DESIGNER_COPY as C } from './room-designer';

/**
 * EC-012 stage 1 = DS-037, web: the room inspector's "Open in room designer". Sign-in off keeps it
 * unavailable with the reason; a design not in the account offers the save; opening calls the
 * server and shows where the room is; differences are read on request and marked reviewed; errors
 * are words, never codes.
 */
const PLAN = '11111111-1111-4111-8111-111111111111';
const LINK = '33333333-3333-4333-8333-333333333333';
const DESIGN = '44444444-4444-4444-8444-444444444444';
const ROOM = 'r1';

const link = (over: Record<string, unknown> = {}) => ({
  id: LINK,
  plan_id: PLAN,
  plan_room_id: ROOM,
  design_project_id: DESIGN,
  linked_plan_version: 2,
  linked_design_version: 1,
  reviewed_plan_version: 2,
  reviewed_design_version: 1,
  plan_changed: false,
  room_changed: false,
  created_at: '2026-11-16T10:00:00.000Z',
  ...over,
});

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

type Route = (url: string, init: RequestInit | undefined) => Response | undefined;

function fetcherOf(routes: Route[]) {
  const calls: { url: string; method: string; body?: unknown }[] = [];
  const fn = vi.fn((url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    for (const r of routes) {
      const res = r(url, init);
      if (res) return Promise.resolve(res);
    }
    return Promise.resolve(json(500, {}));
  });
  return { fetcher: fn as unknown as typeof fetch, calls };
}

const listRoute =
  (items: unknown[]): Route =>
  (url, init) =>
    url.endsWith('/room-links') && (init?.method ?? 'GET') === 'GET'
      ? json(200, { items })
      : undefined;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function flush() {
  for (let i = 0; i < 5; i += 1)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}
async function mount(el: ReactElement) {
  act(() => {
    root.render(el);
  });
  await flush();
}
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name) ?? null;
async function click(name: string) {
  const b = button(name);
  if (!b) throw new Error(`no button "${name}"`);
  act(() => {
    b.click();
  });
  await flush();
}
const text = () => host.textContent ?? '';

describe('Open in room designer (EC-012 stage 1, DS-037)', () => {
  it('stays unavailable with the reason when web sign-in is off', async () => {
    await mount(<OpenInRoomDesigner roomId={ROOM} access={null} />);
    expect(button(C.open)?.getAttribute('aria-disabled')).toBe('true');
    expect(text()).toContain(C.offCaption);
  });

  it('offers to save the plan to the account first', async () => {
    const onSave = vi.fn();
    await mount(
      <OpenInRoomDesigner roomId={ROOM} access={{ planId: null, onSaveToAccount: onSave }} />,
    );
    await click(C.saveFirst);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('opens the room and then says where to find it', async () => {
    const { fetcher, calls } = fetcherOf([
      listRoute([]),
      (url, init) =>
        init?.method === 'POST' && url.endsWith(`/rooms/${ROOM}/design-project`)
          ? json(201, { link: link(), design_project_id: DESIGN, notes: [] })
          : undefined,
    ]);
    await mount(
      <OpenInRoomDesigner
        roomId={ROOM}
        access={{ planId: PLAN, onSaveToAccount: () => {} }}
        fetcher={fetcher}
      />,
    );
    await click(C.open);
    expect(text()).toContain(C.linked);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      `GET /api/v1/plans/${PLAN}/room-links`,
      `POST /api/v1/plans/${PLAN}/rooms/${ROOM}/design-project`,
    ]);
  });

  it('explains a room that cannot be opened, in words', async () => {
    const { fetcher } = fetcherOf([
      listRoute([]),
      (_url, init) =>
        init?.method === 'POST'
          ? json(422, {
              error: {
                code: 'ROOM_NOT_PROJECTABLE',
                message: 'x',
                details: { reason: 'not_closed', message: 'The room walls do not close.' },
                request_id: 'r',
              },
            })
          : undefined,
    ]);
    await mount(
      <OpenInRoomDesigner
        roomId={ROOM}
        access={{ planId: PLAN, onSaveToAccount: () => {} }}
        fetcher={fetcher}
      />,
    );
    await click(C.open);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      `${C.errors.ROOM_NOT_PROJECTABLE} The room walls do not close.`,
    );
  });

  it('lists the differences on request and marks them reviewed', async () => {
    const changed = link({ plan_changed: true });
    const { fetcher, calls } = fetcherOf([
      listRoute([changed]),
      (url) =>
        url.endsWith('/differences')
          ? json(200, {
              link: changed,
              plan_version: 3,
              design_version: 1,
              status: 'changed',
              differences: [
                {
                  key: 'size.width',
                  message: 'Room width: plan 4,200 mm, room 3,600 mm.',
                  kind: 'size',
                  changed_in: 'plan',
                  plan_value: 4200,
                  room_value: 3600,
                },
              ],
            })
          : undefined,
      (url, init) =>
        init?.method === 'POST' && url.endsWith('/reviewed')
          ? json(200, link({ reviewed_plan_version: 3 }))
          : undefined,
    ]);
    await mount(
      <OpenInRoomDesigner
        roomId={ROOM}
        access={{ planId: PLAN, onSaveToAccount: () => {} }}
        fetcher={fetcher}
      />,
    );
    expect(text()).toContain(C.changedSince);
    await click(C.check);
    expect(text()).toContain('Room width: plan 4,200 mm, room 3,600 mm.');
    await click(C.reviewed);
    expect(text()).not.toContain(C.changedSince);
    expect(button(C.check)).not.toBeNull();
    expect(calls.at(-1)).toEqual({
      url: `/api/v1/plans/${PLAN}/room-links/${LINK}/reviewed`,
      method: 'POST',
      body: { plan_version: 3, design_version: 1 },
    });
  });
});
