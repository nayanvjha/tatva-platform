// @vitest-environment jsdom
import { applyPlanCommand, createBlankPlan, emptyRequirements } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLink } from './account/link';
import { MOVE_COPY, moveDesigns, removeDeviceCopies } from './account/move-to-account';
import { MoveToAccountDialog } from './account/MoveToAccountDialog';
import { moveDraftToPlan, writeDraft, writePlanLocks } from './conversation/draft-store';
import { listPlans, loadPlan, newPlanId, savePlan } from './store';
import { openFreshStore } from './store-test-utils';

/**
 * BF-081 item 4 (D-BF-0811): the move reads BF-080's IndexedDB store, opens with every design
 * ticked, sends each design's requirements, conversation and locks, keeps the browser copies, and
 * lists the designs that did not move.
 */
const USER = '22222222-2222-4222-8222-222222222222';
const room = (name: string) =>
  applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
    source: 'user',
  });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

/** A fake API: projects and plans are created; plans named "Broken" fail. */
function fakeApi() {
  const bodies: { url: string; body: unknown }[] = [];
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null;
    bodies.push({ url, body });
    if (url === '/api/v1/home-projects' && init?.method === 'POST')
      return Promise.resolve(
        json(201, {
          id: uuid(),
          name: body!.name,
          archived: false,
          plan_count: 0,
          updated_at: '2026-11-16T10:00:00.000Z',
          cover: null,
          brief: null,
          requirements: body!.requirements ?? null,
          design: body!.design ?? null,
          plans: [],
        }),
      );
    if (url === '/api/v1/plans' && init?.method === 'POST') {
      const scene = (body as { scene: { name: string } }).scene;
      if (scene.name === 'Broken')
        return Promise.resolve(
          json(500, { error: { code: 'INTERNAL_ERROR', message: 'x', details: {} } }),
        );
      return Promise.resolve(
        json(201, {
          id: uuid(),
          title: scene.name,
          current_version: 1,
          status: 'user_edited',
          errors: 0,
          warnings: 0,
          updated_at: '2026-11-16T10:00:00.000Z',
          project_id: (body as { project_id: string }).project_id,
          scene,
          findings: [],
          ladder: [],
        }),
      );
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  }) as unknown as typeof fetch;
  return { fetcher, bodies };
}

beforeEach(async () => {
  window.localStorage.clear();
  await openFreshStore();
});
afterEach(() => vi.unstubAllGlobals());

describe('moving browser designs to the account', () => {
  it('moves requirements, conversation and locks with the plan, links it and keeps the copy', async () => {
    const id = newPlanId();
    await savePlan(id, room('Our flat'));
    writeDraft({
      id,
      conversation: {
        turns: [{ id: 't1', at: '2026-11-16T10:00:00.000Z', from: 'person', text: '2BHK please' }],
      },
      requirements: { ...emptyRequirements(), bedrooms: 2 },
    });
    expect(moveDraftToPlan(id)).toBe(true);
    writePlanLocks(id, [
      {
        id: 'lk1',
        kind: 'outer_walls',
        label: 'Keep the outer walls',
        quote: null,
        created_at: '2026-11-16T10:00:00.000Z',
      },
    ]);
    const { fetcher, bodies } = fakeApi();
    const result = await moveDesigns([id], USER, undefined, fetcher);
    expect(result).toEqual({ moved: [id], failed: [] });
    const project = bodies.find((b) => b.url === '/api/v1/home-projects')!.body as {
      requirements: { bedrooms: number };
      design: { turns: unknown[]; locks: { id: string }[] };
    };
    expect(project.requirements.bedrooms).toBe(2);
    expect(project.design.turns).toHaveLength(1);
    expect(project.design.locks.map((l) => l.id)).toEqual(['lk1']);
    expect(readLink(id, USER)?.version).toBe(1);
    // The browser copy is kept.
    expect((await loadPlan(id))?.name).toBe('Our flat');
  });

  it('a failure leaves the browser copy and lists it; removing copies deletes only moved ones', async () => {
    const good = newPlanId();
    const bad = newPlanId();
    await savePlan(good, room('Good'));
    await savePlan(bad, room('Broken'));
    const { fetcher } = fakeApi();
    const result = await moveDesigns([good, bad], USER, undefined, fetcher);
    expect(result.moved).toEqual([good]);
    expect(result.failed).toEqual([bad]);
    expect(readLink(bad)).toBeNull();
    expect(MOVE_COPY.failed(2)).toBe(
      '2 designs did not move. They are still on this laptop. Try again.',
    );
    await removeDeviceCopies(result.moved, null);
    const left = (await listPlans()).map((p) => p.id);
    expect(left).toEqual([bad]);
  });

  it('the dialog reads IndexedDB and opens with every design ticked', async () => {
    const a = newPlanId();
    const b = newPlanId();
    await savePlan(a, room('First home'));
    await savePlan(b, room('Second home'));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
    proto.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    proto.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    const root: Root = createRoot(host);
    act(() =>
      root.render(
        <MoveToAccountDialog
          open
          userId={USER}
          currentPlanId={null}
          onClose={() => undefined}
          onMoved={() => undefined}
        />,
      ),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(document.body.textContent).toContain(MOVE_COPY.title);
    const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    expect(boxes.every((x) => x.checked)).toBe(true);
    expect(document.body.textContent).toContain('First home');
    act(() => root.unmount());
    host.remove();
  });
});
