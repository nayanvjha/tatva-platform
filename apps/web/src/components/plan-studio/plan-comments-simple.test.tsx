// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDraft, readPlanConversation } from './conversation/draft-store';
import { COMMENT_COPY, CommentsPanel } from './share/CommentsPanel';

/**
 * BF-140 section 7 items 7 and 8: comments are not the conversation. The comment box is its own
 * control ("Comment for people on this plan"); its text goes to the plan's comment route only and
 * never reaches the conversation store, the rule-based reader or the AI gateway.
 */
const PLAN = '11111111-1111-4111-8111-111111111111';
const SECRET = 'Pooja room should be in the north east corner';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const wait = (ms = 0) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const thread = {
  id: '33333333-3333-4333-8333-333333333333',
  anchor: { kind: 'element', element_kind: 'room', element_id: 'r1' },
  x_mm: 1500,
  y_mm: 1500,
  made_on_version: 1,
  orphaned_in_version: null,
  resolved: false,
  unread: false,
  last_activity_at: '2026-11-16T10:00:00.000Z',
  comments: [],
};

let root: Root;
let host: HTMLDivElement;
const calls: { url: string; body: string | null }[] = [];

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, body: (init?.body as string | undefined) ?? null });
      if (url.startsWith(`/api/v1/plans/${PLAN}/threads/read`))
        return Promise.resolve(new Response(null, { status: 204 }));
      if (url === `/api/v1/plans/${PLAN}/threads` && init?.method === 'POST')
        return Promise.resolve(json(201, thread));
      if (url.startsWith(`/api/v1/plans/${PLAN}/threads`))
        return Promise.resolve(json(200, { items: [], unread_count: 0, people: [] }));
      return Promise.resolve(json(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } }));
    }),
  );
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('comments in Simple mode', () => {
  it('uses its own box and plain words', () => {
    expect(COMMENT_COPY.box).toBe('Comment for people on this plan');
    expect(COMMENT_COPY.tap_room).toBe('Tap a room to comment on it');
    expect(COMMENT_COPY.whole_plan).toBe('Comment on the whole plan');
    expect(COMMENT_COPY.orphan(3)).toBe('On a part that was removed in version 3');
  });

  it('sends comment text to the comment route only; the conversation store never gets it', async () => {
    act(() =>
      root.render(<CommentsPanel planId={PLAN} selectedRoom={{ id: 'r1', name: 'Pooja' }} />),
    );
    await wait();
    expect(document.body.textContent).toContain('Comment on Pooja');
    const box = document.querySelector<HTMLTextAreaElement>('[data-testid="comment-box"]')!;
    act(() => {
      // React reads the value through the prototype setter, as a person typing would set it.
      const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
      desc.set?.call(box, SECRET);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const post = [...document.querySelectorAll('button')].find(
      (b) => b.textContent === COMMENT_COPY.post,
    )!;
    act(() => post.click());
    await wait();
    const withText = calls.filter((c) => c.body?.includes(SECRET));
    expect(withText.map((c) => c.url)).toEqual([`/api/v1/plans/${PLAN}/threads`]);
    expect(JSON.parse(withText[0]!.body!)).toEqual({
      anchor: { kind: 'element', element_kind: 'room', element_id: 'r1' },
      body: SECRET,
    });
    // Nothing reached the reader, the assistant or the interpret route.
    expect(calls.some((c) => /interpret|brief\/read|assistant|explain/.test(c.url))).toBe(false);
    // The conversation store (BF-020) holds no comment text.
    expect(readPlanConversation(PLAN)).toBeNull();
    expect(JSON.stringify(readDraft() ?? {})).not.toContain(SECRET);
    for (let i = 0; i < localStorage.length; i++)
      expect(localStorage.getItem(localStorage.key(i)!) ?? '').not.toContain(SECRET);
  });

  it('imports nothing from the conversation, the reader or the gateway', () => {
    const src = readFileSync(join(__dirname, 'share', 'CommentsPanel.tsx'), 'utf8');
    expect(src).not.toMatch(
      /from '\.\.\/conversation|from '\.\.\/store'|@tatva\/ai|model-path|interpret/,
    );
  });
});
