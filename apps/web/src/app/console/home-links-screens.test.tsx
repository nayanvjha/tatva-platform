// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AdminClient from '@/lib/admin-client';

/**
 * W0.03 console (ADM-W003-1): the jobs waiting for a home project, with the integrity counts, the
 * homeowner's projects (candidates first) and Link behind a reason; the empty list says so.
 */
const adminRead = vi.fn<(path: string, schema: unknown, o?: unknown) => Promise<unknown>>();
const adminSend =
  vi.fn<
    (m: string, path: string, body: unknown, schema: unknown, reason?: string) => Promise<unknown>
  >();
vi.mock('@/lib/admin-client', async () => {
  const actual = await vi.importActual<typeof AdminClient>('@/lib/admin-client');
  return {
    ...actual,
    adminRead: (p: string, s: unknown, o?: unknown) => adminRead(p, s, o),
    adminSend: (m: string, p: string, b: unknown, s: unknown, r?: string) =>
      adminSend(m, p, b, s, r),
  };
});
vi.mock('@/lib/verification-session', () => ({
  reasonFor: () => 'Ticket 41',
  rememberReason: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
  usePathname: () => '/projects/home-links',
  useSearchParams: () => new URLSearchParams(),
}));

const { HomeLinksScreen } = await import('./(app)/projects/home-links/HomeLinksScreen');
const { ADMIN_NAV } = await import('@/components/admin/nav');

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const integrity = {
  jobs: { total: 5, linked: 3, erased: 0, ambiguous: 1, unlinked: 1, unexplained: 0 },
  canvases_without_project: 0,
  canvases_without_project_since: null,
  plans_without_project: 2,
  pinned_without_version: 0,
  approvals_without_project: 0,
};
const waiting = {
  data: [
    {
      job_id: id(1),
      title: 'Kitchen and living',
      conversation_id: id(2),
      state: 'ambiguous',
      candidates: [
        { id: id(10), name: 'Villa' },
        { id: id(11), name: 'Flat' },
      ],
      homeowner_projects: [
        { id: id(11), name: 'Flat' },
        { id: id(10), name: 'Villa' },
        { id: id(12), name: 'Office' },
      ],
      created_at: '2026-11-20T06:00:00.000Z',
    },
  ],
};

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  adminRead.mockReset();
  adminSend.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
const render = async () => {
  act(() => root.render(<HomeLinksScreen />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('jobs without a project (W0.03)', () => {
  it('shows the counts and the waiting job with its candidates first, read with the access reason', async () => {
    adminRead.mockImplementation((p) =>
      Promise.resolve(p === '/projects/integrity' ? integrity : waiting),
    );
    await render();
    expect(host.querySelector('h1')!.textContent).toBe('Jobs without a project');
    expect(host.querySelector('[data-testid="integrity"]')!.textContent).toContain(
      '5 jobs: 3 linked, 1 ambiguous, 1 with no match, 0 erased, 0 unexplained.',
    );
    const list = host.querySelector('[data-testid="home-links"]')!;
    expect(list.textContent).toContain('Kitchen and living');
    expect(list.textContent).toContain('Ambiguous');
    const options = [...list.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toEqual(['Villa', 'Flat', 'Office']);
    expect(adminRead).toHaveBeenCalledWith('/projects/home-links', expect.anything(), {
      accessReason: 'Ticket 41',
    });
  });

  it('an empty list says every job is linked', async () => {
    adminRead.mockImplementation((p) =>
      Promise.resolve(p === '/projects/integrity' ? integrity : { data: [] }),
    );
    await render();
    expect(host.textContent).toContain('Every job is linked to a home project.');
  });

  it('is in the console menu for Operations', () => {
    const item = ADMIN_NAV.flatMap((g) => g.items).find((i) => i.href === '/projects/home-links');
    expect(item).toMatchObject({ label: 'Jobs without a project', roles: ['ops'] });
  });
});
