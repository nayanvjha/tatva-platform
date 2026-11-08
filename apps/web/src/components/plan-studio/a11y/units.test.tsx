// @vitest-environment jsdom
import { analysePlan, applyPlanCommand, createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnnouncer } from './announce';
import { describeChange } from './describe';
import { LiveRegions } from './LiveRegions';
import { nearestInDirection, readingOrder } from './order';

const room = (x: number, y: number, w: number, h: number, name: string) =>
  ({
    type: 'add_rect_room',
    x_mm: x,
    y_mm: y,
    w_mm: w,
    h_mm: h,
    name,
    room_type: 'other',
    source: 'user',
  }) as const;

function grid() {
  let p = createBlankPlan('Order');
  p = applyPlanCommand(p, room(0, 0, 4_000, 3_000, 'Top left'));
  p = applyPlanCommand(p, room(4_000, 0, 4_000, 3_000, 'Top right'));
  p = applyPlanCommand(p, room(0, 3_000, 4_000, 3_000, 'Bottom left'));
  return p;
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('announcements (DS-030)', () => {
  it('a burst of polite messages is said once, as its last message', () => {
    vi.useFakeTimers();
    const a = createAnnouncer(250);
    const heard: string[] = [];
    a.subscribe((m) => heard.push(`${m.assertive ? '!' : ''}${m.text}`));
    for (let i = 1; i <= 5; i++) a.say(`Moved ${i * 100} millimetres`);
    expect(heard).toEqual([]);
    vi.advanceTimersByTime(249);
    expect(heard).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(heard).toEqual(['Moved 500 millimetres']);
    a.say('That move cannot be made.', { assertive: true });
    expect(heard).toEqual(['Moved 500 millimetres', '!That move cannot be made.']);
    a.say('   ');
    vi.advanceTimersByTime(1_000);
    expect(heard).toHaveLength(2);
    a.dispose();
  });

  it('live regions exist from the start and repeat the same words', () => {
    const a = createAnnouncer(0);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<LiveRegions announcer={a} />));
    const polite = host.querySelector('[aria-live="polite"]')!;
    const alert = host.querySelector('[aria-live="assertive"]')!;
    expect(polite.textContent).toBe('');
    expect(alert.getAttribute('role')).toBe('alert');
    act(() => {
      a.say('Undone: Wall added');
      a.flush();
    });
    const first = polite.textContent;
    act(() => {
      a.say('Undone: Wall added');
      a.flush();
    });
    expect(polite.textContent?.trim()).toBe('Undone: Wall added');
    expect(polite.textContent).not.toBe(first);
    act(() => a.say('Type the real length.', { assertive: true }));
    expect(alert.textContent?.trim()).toBe('Type the real length.');
    act(() => root.unmount());
  });
});

describe('describing a change (DS-030)', () => {
  it('names added rooms, renames, sizes and moves in plain words', () => {
    const a = createBlankPlan('D');
    const b = applyPlanCommand(a, room(0, 0, 3_000, 2_700, 'Kitchen'));
    const say = (p: typeof a, q: typeof a) =>
      describeChange(p, q, analysePlan(p), analysePlan(q), 'metric');
    expect(say(a, b)).toBe('Kitchen added');
    const id = b.rooms[0]!.id;
    const c = applyPlanCommand(b, { type: 'update_room', id, name: 'Pantry' });
    expect(say(b, c)).toBe('Kitchen renamed to Pantry');
    const right = b.walls.find((w) => {
      const na = b.nodes.find((n) => n.id === w.a)!;
      const nb = b.nodes.find((n) => n.id === w.b)!;
      return na.x_mm === 3_000 && nb.x_mm === 3_000;
    })!;
    const wider = applyPlanCommand(b, { type: 'move_wall', id: right.id, dx_mm: 300, dy_mm: 0 });
    expect(say(b, wider)).toMatch(/^Kitchen is now \d\.\d by \d\.\d metres$/);
    expect(say(b, b)).toBeNull();
    expect(say(b, a)).toBe('Kitchen removed');
  });
});

describe('reading order and direction (DS-030)', () => {
  it('rooms come first, top row left to right, then walls and openings', () => {
    const p = grid();
    const order = readingOrder(p, analysePlan(p));
    const names = order
      .filter((x) => x.kind === 'room')
      .map((x) => p.rooms.find((r) => r.id === x.id)!.name);
    expect(names).toEqual(['Top left', 'Top right', 'Bottom left']);
    const firstWall = order.findIndex((x) => x.kind === 'wall');
    expect(order.slice(0, firstWall).every((x) => x.kind === 'room')).toBe(true);
    expect(order.filter((x) => x.kind === 'wall')).toHaveLength(p.walls.length);
  });

  it('Alt and an arrow finds the nearest room that way, and nothing past the edge', () => {
    const p = grid();
    const an = analysePlan(p);
    const rooms = readingOrder(p, an).filter((x) => x.kind === 'room');
    const id = (n: string) => p.rooms.find((r) => r.name === n)!.id;
    const from = { x: 2_000, y: 1_500 };
    const tl = { kind: 'room' as const, id: id('Top left') };
    expect(nearestInDirection(p, an, rooms, from, 'right', tl)?.id).toBe(id('Top right'));
    expect(nearestInDirection(p, an, rooms, from, 'down', tl)?.id).toBe(id('Bottom left'));
    expect(nearestInDirection(p, an, rooms, from, 'left', tl)).toBeNull();
  });
});
