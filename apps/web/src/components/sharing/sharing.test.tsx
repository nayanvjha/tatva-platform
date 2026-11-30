// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNeverIndexed } from '@/proxy';
import { ProjectTeamPanel } from './ProjectTeamPanel';
import { RoomShareView } from './RoomShareView';
import { safeReturnPath, signInHref } from './return-path';
import { ROOM_SHARE_COPY, TEAM_COPY } from './share-copy';

/**
 * EC-018 web (D-EC-1801, D-EC-1802, D-EC-1804, D-EC-1807, D-EC-1808): safe return paths for the
 * general sign-in page, the shared room design's states (the same words for every failed open), the
 * professional's sign-in prompt, and a home project's people and checklist. TEST FIXTURE data only.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, code: string) =>
  json(status, { error: { code, message: code, details: {}, request_id: 'r' } });

describe('safe return paths (003a gap)', () => {
  it('keeps same-site paths and sends everything else home', () => {
    expect(safeReturnPath('/rooms/received/a/b')).toBe('/rooms/received/a/b');
    expect(safeReturnPath('/studio/plan/projects?x=1')).toBe('/studio/plan/projects?x=1');
    expect(safeReturnPath(['/ideas', '/evil'])).toBe('/ideas');
    for (const bad of [
      undefined,
      '',
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/ evil',
      '/\tevil',
      'javascript:alert(1)',
      '/javascript:alert(1)',
      '/console/people',
      '/api/v1/me',
      '/sign-in',
      '/sign-in?next=/x',
      `/${'a'.repeat(600)}`,
    ])
      expect(safeReturnPath(bad), String(bad)).toBe('/');
    expect(safeReturnPath('//x', '/studio/plan')).toBe('/studio/plan');
  });

  it('builds the sign-in link back to this page', () => {
    expect(signInHref('/rooms/received/a/b')).toBe('/sign-in?next=%2Frooms%2Freceived%2Fa%2Fb');
    expect(signInHref('//evil')).toBe('/sign-in');
  });

  it('never indexes the sign-in page or shared designs', () => {
    expect(isNeverIndexed('/sign-in')).toBe(true);
    expect(isNeverIndexed('/shared/room/abc')).toBe(true);
    expect(isNeverIndexed('/rooms/received/a/b')).toBe(true);
    expect(isNeverIndexed('/products')).toBe(false);
  });
});

describe('screens', () => {
  let host: HTMLDivElement;
  let root: Root;
  let answer: (url: string, init?: RequestInit) => Response;
  const calls: { url: string; method: string; body: unknown }[] = [];

  beforeEach(() => {
    calls.length = 0;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({
          url,
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        return Promise.resolve(answer(url, init));
      }),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const step = (fn: () => void) =>
    act(async () => {
      fn();
      await new Promise((r) => setTimeout(r, 0));
    });
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === text)!;
  const setValue = (el: HTMLInputElement, value: string) => {
    const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    proto.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  const design = {
    project_title: 'TEST FIXTURE bedroom',
    version_number: 2,
    kind: 'ai_redesign',
    made_with_ai: true,
    image_url: 'https://files.example.test/after.jpg',
    before_url: 'https://files.example.test/before.jpg',
    urls_expire_at: new Date(Date.now() + 600_000).toISOString().replace(/\.\d{3}Z$/, '.000Z'),
    created_at: '2026-11-21T10:00:00.000Z',
    approved: true,
    output_level: 1,
    output_level_reason: 'Made with Tatva AI',
  };

  it('shows the one version with before, after and "Made with Tatva AI"', async () => {
    answer = () => json(200, design);
    await step(() =>
      root.render(<RoomShareView source={{ kind: 'token', token: 'a'.repeat(43) }} />),
    );
    await step(() => undefined);
    expect(host.querySelector('[data-testid="room-share-view"]')).not.toBeNull();
    expect(host.textContent).toContain('TEST FIXTURE bedroom');
    expect(host.textContent).toContain('Version 2');
    expect(host.textContent).toContain(ROOM_SHARE_COPY.made_with_ai);
    expect(host.textContent).toContain(ROOM_SHARE_COPY.chosen);
    expect(host.textContent).toContain(ROOM_SHARE_COPY.banner);
    const imgs = [...host.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(imgs).toEqual([design.before_url, design.image_url]);
    expect(calls[0]!.url).toBe(`/api/v1/rooms/shared/${'a'.repeat(43)}`);
  });

  it('says the same words for a missing, ended or stopped link', async () => {
    for (const r of [fail(404, 'NOT_FOUND'), fail(429, 'RATE_LIMITED')]) {
      answer = () => r.clone();
      await step(() =>
        root.render(<RoomShareView source={{ kind: 'token', token: `${'b'.repeat(42)}c` }} />),
      );
      await step(() => undefined);
      expect(host.querySelector('[data-testid="room-share-gone"]')?.textContent).toContain(
        'This link is private or has expired',
      );
    }
  });

  it('asks a signed-out professional to sign in and come back', async () => {
    answer = () => fail(401, 'UNAUTHENTICATED');
    window.history.pushState({}, '', '/rooms/received/c1/s1');
    await step(() =>
      root.render(
        <RoomShareView source={{ kind: 'conversation', conversationId: 'c1', shareId: 's1' }} />,
      ),
    );
    await step(() => undefined);
    const link = host.querySelector('[data-testid="room-share-sign-in"] a')!;
    expect(link.getAttribute('href')).toBe('/sign-in?next=%2Frooms%2Freceived%2Fc1%2Fs1');
  });

  it('names the sender for a professional', async () => {
    answer = () =>
      json(200, { ...design, homeowner_first_name: 'Meera', sent_at: design.created_at });
    await step(() =>
      root.render(
        <RoomShareView source={{ kind: 'conversation', conversationId: 'c1', shareId: 's1' }} />,
      ),
    );
    await step(() => undefined);
    expect(host.textContent).toContain(ROOM_SHARE_COPY.received_banner('Meera'));
  });

  it('lists the owner and people with roles, and keeps the checklist', async () => {
    const pid = '00000000-0000-4000-8000-000000018001';
    let items: unknown[] = [];
    answer = (url, init) => {
      if (url.endsWith('/people'))
        return json(200, {
          project_id: pid,
          people: [
            {
              role: 'owner',
              status: 'owner',
              first_name: 'Meera',
              phone_last4: null,
              is_me: true,
              plans: [],
            },
            {
              role: 'commenter',
              status: 'active',
              first_name: 'Arjun',
              phone_last4: null,
              is_me: false,
              plans: [
                { plan_id: '00000000-0000-4000-8000-000000018002', title: 'TEST FIXTURE plan' },
              ],
            },
            {
              role: 'viewer',
              status: 'invited',
              first_name: null,
              phone_last4: '4321',
              is_me: false,
              plans: [
                { plan_id: '00000000-0000-4000-8000-000000018002', title: 'TEST FIXTURE plan' },
              ],
            },
          ],
        });
      if (init?.method === 'POST')
        items = [
          {
            id: '00000000-0000-4000-8000-000000018003',
            title: 'Soil test',
            who: 'Engineer',
            due_on: null,
            done: false,
            done_at: null,
            done_by_first_name: null,
            created_at: '2026-11-21T10:00:00.000Z',
          },
        ];
      return json(init?.method === 'POST' ? 201 : 200, { project_id: pid, items, max: 100 });
    };
    await step(() => root.render(<ProjectTeamPanel projectId={pid} archived={false} />));
    await step(() => undefined);
    const text = host.textContent ?? '';
    expect(text).toContain('Meera (You)');
    expect(text).toContain(TEAM_COPY.role.owner);
    expect(text).toContain('Arjun');
    expect(text).toContain(TEAM_COPY.role.commenter);
    expect(text).toContain(TEAM_COPY.number_ending('4321'));
    expect(text).toContain(TEAM_COPY.invited);
    expect(text).toContain(TEAM_COPY.checklist_empty);
    expect(text).toContain(TEAM_COPY.no_date_note);
    const inputs = [...host.querySelectorAll('input')] as HTMLInputElement[];
    await step(() => setValue(inputs[0]!, 'Soil test'));
    await step(() => setValue(inputs[1]!, 'Engineer'));
    await step(() => button(TEAM_COPY.add).click());
    await step(() => undefined);
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe(`/api/v1/home-projects/${pid}/steps`);
    expect(post.body).toEqual({ title: 'Soil test', who: 'Engineer', due_on: null });
    expect(host.textContent).toContain('Soil test');
  });

  it('an archived project shows the checklist read-only', async () => {
    const pid = '00000000-0000-4000-8000-000000018004';
    answer = (url) =>
      url.endsWith('/people')
        ? json(200, { project_id: pid, people: [] })
        : json(200, { project_id: pid, items: [], max: 100 });
    await step(() => root.render(<ProjectTeamPanel projectId={pid} archived />));
    await step(() => undefined);
    expect(host.textContent).toContain(TEAM_COPY.archived);
    expect(host.querySelector('form')).toBeNull();
  });
});
