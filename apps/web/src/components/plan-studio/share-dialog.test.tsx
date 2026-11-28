// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXPIRY,
  EXPIRY_WORDS,
  ROLE_WORDS,
  SHARE_COPY,
  SHARED_VIEW_COPY,
  shareUrl,
} from './share/share-copy';
import { ShareDialog } from './share/ShareDialog';

/**
 * BF-140 section 8: the dialog copy word for word, the plain role words (D-BF-1401), the link life
 * choices with 30 days first chosen (D-BF-1402), the signed-out card, the editor's second tap, and
 * focus going back to "Share" when the dialog closes.
 */
const PLAN = '11111111-1111-4111-8111-111111111111';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function polyfillDialog() {
  const proto = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
  proto.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  proto.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
}
const wait = (ms = 0) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim() === name,
  ) ?? null;
const text = () => document.body.textContent ?? '';

let root: Root;
let host: HTMLDivElement;
const calls: { url: string; method: string; body: unknown }[] = [];

beforeEach(() => {
  polyfillDialog();
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : null });
      if (url === `/api/v1/plans/${PLAN}/shares` && method === 'GET')
        return Promise.resolve(
          json(200, {
            links: [],
            members: [],
            conversations: [],
            limits: { members_per_plan: 10, links_per_plan: 5 },
          }),
        );
      if (url === `/api/v1/plans/${PLAN}/shares` && method === 'POST')
        return Promise.resolve(
          json(201, {
            share_id: '22222222-2222-4222-8222-222222222222',
            token: 'A'.repeat(43),
            expires_at: '2026-12-16T10:00:00.000Z',
          }),
        );
      if (url === '/api/v1/conversations')
        return Promise.resolve(
          json(200, {
            data: [],
            next_cursor: null,
            meta: { unread_conversations: 0, new_total: null },
          }),
        );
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

describe('the sharing words (section 8)', () => {
  it('match the copy deck word for word', () => {
    expect(SHARE_COPY.title).toBe('Share your home plan');
    expect(SHARE_COPY.link_heading).toBe('Share with my architect');
    expect(SHARE_COPY.link_help).toBe(
      'Anyone with this link can look at your plan. They cannot change it.',
    );
    expect([SHARE_COPY.make_link, SHARE_COPY.copy_link, SHARE_COPY.stop]).toEqual([
      'Make a view-only link',
      'Copy link',
      'Stop sharing',
    ]);
    expect(SHARE_COPY.copied).toBe('Link copied.');
    expect(SHARE_COPY.stopped).toBe('This link no longer works.');
    expect(SHARE_COPY.invite_heading).toBe('Invite people');
    expect(SHARE_COPY.phone_label).toBe('Their phone number');
    expect(SHARE_COPY.invite).toBe('Invite');
    expect(SHARE_COPY.pending).toBe(
      'Invited. They will see it when they sign in to Tatva with this number.',
    );
    expect(SHARE_COPY.empty).toBe('You have not shared this plan yet.');
    expect(SHARE_COPY.making).toBe('Making your link');
    expect(SHARE_COPY.link_error).toBe('The link could not be made. Try again.');
    expect(SHARE_COPY.send_heading).toBe('Send to a Tatva professional');
    expect(SHARED_VIEW_COPY.banner).toBe(
      'Shared with you. You can look at this plan but not change it.',
    );
    expect(SHARED_VIEW_COPY.screening).toBe('This is a screening check, not a building approval.');
    expect(SHARED_VIEW_COPY.stopped).toBe(
      'This link has stopped working. Ask the person who shared it for a new one.',
    );
  });

  it('names roles in plain words and offers three link lives, 30 days first chosen', () => {
    expect(ROLE_WORDS).toEqual({
      viewer: 'Can look',
      commenter: 'Can look and comment',
      editor: 'Can change the plan',
    });
    expect(Object.values(EXPIRY_WORDS)).toEqual(['7 days', '30 days', 'Until I stop it']);
    expect(DEFAULT_EXPIRY).toBe('30_days');
    expect(shareUrl('https://tatva.example', 'abc')).toBe(
      'https://tatva.example/studio/plan/shared/abc',
    );
  });

  it('never says "Tatva AI" and has no em dash', () => {
    for (const s of [...Object.values(SHARE_COPY), ...Object.values(SHARED_VIEW_COPY)]) {
      if (typeof s !== 'string') continue;
      expect(s).not.toMatch(/\bAI\b/);
      expect(s).not.toContain('—');
    }
  });
});

describe('ShareDialog', () => {
  it('shows the save card for a plan saved only in this browser', async () => {
    const save = vi.fn();
    act(() =>
      root.render(
        <ShareDialog open onClose={() => {}} accountPlanId={null} onSaveToAccount={save} />,
      ),
    );
    await wait();
    expect(text()).toContain('Save this plan to your account to share it.');
    act(() => button('Save to my account')!.click());
    expect(save).toHaveBeenCalledOnce();
    expect(calls).toEqual([]);
  });

  it('makes a 30 day link by default, shows it once, and keeps the editor behind a second tap', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(() => Promise.resolve()) },
      configurable: true,
    });
    act(() =>
      root.render(
        <ShareDialog open onClose={() => {}} accountPlanId={PLAN} onSaveToAccount={() => {}} />,
      ),
    );
    await wait();
    expect(text()).toContain('You have not shared this plan yet.');
    const checked = document.querySelector<HTMLInputElement>('input[value="30_days"]');
    expect(checked?.checked).toBe(true);
    act(() => button('Make a view-only link')!.click());
    await wait();
    const post = calls.find((c) => c.method === 'POST');
    expect(post?.body).toEqual({ expiry: '30_days' });
    const link = document.querySelector<HTMLInputElement>('[data-testid="share-link"] input');
    expect(link?.value).toMatch(/\/studio\/plan\/shared\/A{43}$/);
    act(() => button('Copy link')!.click());
    await wait();
    expect(document.querySelector('[data-testid="share-live"]')?.textContent).toBe('Link copied.');
    // The editor role: under "More choices", then a second tap with the warning.
    expect(document.querySelector('input[value="editor"]')).toBeNull();
    act(() => button('More choices')!.click());
    act(() => document.querySelector<HTMLInputElement>('input[value="editor"]')!.click());
    expect(text()).toContain(
      'They can change your plan. You can undo their changes from Versions.',
    );
    expect(document.querySelector<HTMLInputElement>('input[value="editor"]')!.checked).toBe(false);
    act(() => button('Yes, let them change it')!.click());
    expect(document.querySelector<HTMLInputElement>('input[value="editor"]')!.checked).toBe(true);
  });

  it('returns focus to "Share" when it closes', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Share';
    document.body.appendChild(opener);
    opener.focus();
    act(() =>
      root.render(
        <ShareDialog open onClose={() => {}} accountPlanId={null} onSaveToAccount={() => {}} />,
      ),
    );
    await wait();
    act(() =>
      root.render(
        <ShareDialog
          open={false}
          onClose={() => {}}
          accountPlanId={null}
          onSaveToAccount={() => {}}
        />,
      ),
    );
    await wait();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
