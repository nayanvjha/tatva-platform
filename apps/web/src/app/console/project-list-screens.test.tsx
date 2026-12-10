// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_NAV } from '@/components/admin/nav';
import {
  datesInOrder,
  projectListPath,
  ProjectListView,
  type ProjectFilters,
} from './(app)/projects/ProjectListView';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

/** MVP-T17: the console project list body, its filters and its place in the nav. */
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

const rows = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    title: 'Living room',
    status: 'proposed' as const,
    area: null,
    created_at: '2026-12-09T05:00:00.000Z',
    updated_at: '2026-12-09T05:00:00.000Z',
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    title: 'Kitchen in Sector 56',
    status: 'cancelled' as const,
    area: 'Sector 56',
    created_at: '2026-03-01T04:30:00.000Z',
    updated_at: '2026-03-02T04:30:00.000Z',
  },
];
const areas = [{ id: '00000000-0000-4000-8000-0000000000a1', name: 'Sector 56' }];

function render(over: Partial<Parameters<typeof ProjectListView>[0]> = {}) {
  const onFilters = vi.fn();
  const onMore = vi.fn();
  act(() =>
    root.render(
      <ProjectListView
        rows={rows}
        areas={areas}
        filters={{}}
        reason="Ticket 5101"
        hasMore={false}
        loading={false}
        loadingMore={false}
        moreFailed={false}
        onFilters={onFilters}
        onMore={onMore}
        {...over}
      />,
    ),
  );
  return { onFilters, onMore };
}

describe('console project list (MVP-T17)', () => {
  it('is in the nav for ops and support, at /projects', () => {
    const items = ADMIN_NAV.flatMap((g) => g.items);
    expect(items.find((i) => i.href === '/projects')?.roles).toEqual(['ops', 'support']);
  });

  it('lists each job linked to its record, with status, area and created date', () => {
    render();
    const links = [...host.querySelectorAll('tbody a')].map((a) => [
      a.textContent,
      a.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Living room', `/projects/${rows[0]!.id}`],
      ['Kitchen in Sector 56', `/projects/${rows[1]!.id}`],
    ]);
    expect(host.textContent).toContain('Not given');
    expect(host.textContent).toContain('1 Mar 2026');
    expect(host.textContent).toContain('Ticket 5101');
  });

  it('sends a filter change and offers Load more only when there is more', () => {
    const { onFilters, onMore } = render({ hasMore: true });
    const status = host.querySelector<HTMLSelectElement>('select')!;
    act(() => {
      status.value = 'cancelled';
      status.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onFilters).toHaveBeenCalledWith({ status: 'cancelled' });
    const more = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Load more')!;
    act(() => more.click());
    expect(onMore).toHaveBeenCalled();
    render({ hasMore: false });
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Load more')).toBe(
      false,
    );
  });

  it('shows the empty state and the date order warning', () => {
    render({ rows: [], filters: { created_from: '2026-03-02', created_to: '2026-03-01' } });
    expect(host.querySelector('[data-testid="projects-empty"]')).not.toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/before the "from" date/);
  });

  it('builds the query from the filters and the cursor, leaving empty ones out', () => {
    const f: ProjectFilters = { status: 'active', created_from: '2026-03-01' };
    expect(projectListPath(f, null)).toBe('/projects/browse?status=active&created_from=2026-03-01');
    expect(projectListPath({}, 'abc')).toBe('/projects/browse?cursor=abc');
    expect(projectListPath({}, null)).toBe('/projects/browse');
    expect(datesInOrder({ created_from: '2026-03-02', created_to: '2026-03-01' })).toBe(false);
    expect(datesInOrder({ created_to: '2026-03-01' })).toBe(true);
  });
});
