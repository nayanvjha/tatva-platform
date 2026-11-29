// @vitest-environment jsdom
import type { AdminCollection, AdminCollectionItem, AdminTaxonomyNode } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/collections',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('notFound');
  },
}));
const adminGet = vi.fn<(path: string) => Promise<unknown>>();
vi.mock('@/lib/admin-api', () => ({ adminGet: (path: string) => adminGet(path) }));
const role = { current: 'ops' as 'ops' | 'support' | 'super_admin' };
vi.mock('@/lib/admin-session', () => ({
  requireStaff: () => Promise.resolve({ id: 's1', role: role.current }),
  signInAgain: vi.fn(),
}));

const { navFor, COLLECTIONS_GROUP } = await import('@/components/admin/nav');
const views = await import('@/components/admin/collections/pages');
const { BuilderItems, moveTo, dropIndex, specPatch } =
  await import('@/components/admin/collections/CollectionActions');
const { default: CollectionsPage } = await import('./(app)/collections/page');
const { default: TaggingPage } = await import('./(app)/collections/tagging/page');
const { default: IngestionPage } = await import('./(app)/collections/ingestion/page');

const T = '2026-11-25T06:00:00.000Z';
const collection = (o: Partial<AdminCollection> = {}): AdminCollection => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  slug: 'pooja-corners',
  title: 'Pooja corners',
  dek: null,
  kind: 'editorial',
  status: 'draft',
  primary_node_id: null,
  cover_file_id: null,
  rule: null,
  starts_at: null,
  ends_at: null,
  published_at: null,
  unpublished_at: null,
  item_count: 3,
  visible_count: 2,
  updated_at: T,
  ...o,
});
const item = (n: number): AdminCollectionItem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  position: n,
  pinned: false,
  made_with_ai: false,
  studio_design_id: null,
  library_asset_id: null,
  design_id: null,
  title: `Design ${n}`,
  file_id: null,
  visible: true,
  node_ids: [],
  spec: {},
});
const ok = (data: unknown) => Promise.resolve({ ok: true, status: 200, data });

beforeEach(() => {
  role.current = 'ops';
  adminGet.mockReset();
});

describe('nav (G-06)', () => {
  it('shows the Collections group only while the switch is on, to Ops and Support', () => {
    expect(navFor('ops').map((g) => g.label)).not.toContain(COLLECTIONS_GROUP);
    const on = navFor('support', { collections: true }).find((g) => g.label === COLLECTIONS_GROUP);
    expect(on?.items.map((i) => i.href)).toEqual([
      '/collections',
      '/collections/taxonomy',
      '/collections/ingestion',
      '/collections/tagging',
      '/collections/expiry',
    ]);
  });
});

describe('Collections screens in each state', () => {
  it('list: rows with live counts; empty; error; Support gets no New collection', async () => {
    adminGet.mockReturnValueOnce(ok({ data: [collection()], min_live_items: 12 }));
    const html = renderToStaticMarkup(await CollectionsPage());
    expect(html).toContain('Pooja corners');
    expect(html).toContain('2 of 3');
    expect(html).toContain('New collection');
    expect(html).toContain('at least 12 live items');
    role.current = 'support';
    adminGet.mockReturnValueOnce(ok({ data: [], min_live_items: 12 }));
    const empty = renderToStaticMarkup(await CollectionsPage());
    expect(empty).toContain('No collections yet.');
    expect(empty).not.toContain('New collection');
    adminGet.mockReturnValueOnce(Promise.resolve({ ok: false, status: 500 }));
    expect(renderToStaticMarkup(await CollectionsPage())).toContain('load this list.');
    adminGet.mockReturnValueOnce(Promise.resolve({ ok: false, status: 404 }));
    await expect(CollectionsPage()).rejects.toThrow('notFound');
  });

  it('builder: status line, publish control for Ops, none for Support', () => {
    const detail = {
      collection: collection({ status: 'scheduled', published_at: T }),
      items: [item(1), item(2)],
    };
    const ops = renderToStaticMarkup(<views.CollectionBuilderView detail={detail} canEdit />);
    expect(ops).toContain('Scheduled · 2 live items of 3');
    expect(ops).toContain('Publish');
    expect(ops).toContain('Move up');
    const sup = renderToStaticMarkup(
      <views.CollectionBuilderView detail={detail} canEdit={false} />,
    );
    expect(sup).not.toContain('Publish');
    expect(sup).not.toContain('Move up');
  });

  it('taxonomy: draft nodes offer Make live and Retire; retired ones offer nothing', () => {
    const node = (o: Partial<AdminTaxonomyNode>): AdminTaxonomyNode => ({
      id: '00000000-0000-4000-8000-0000000000a1',
      kind: 'rooms',
      slug: 'kitchen',
      path: 'rooms/kitchen',
      parent_id: null,
      title: 'Kitchen',
      description: null,
      seo_title: null,
      seo_description: null,
      position: 0,
      status: 'draft',
      replacement_id: null,
      synonyms: [],
      live_items: 0,
      filed_items: 0,
      spec_field_count: 11,
      ...o,
    });
    const html = renderToStaticMarkup(
      <views.TaxonomyView
        nodes={[
          node({}),
          node({
            id: '00000000-0000-4000-8000-0000000000a2',
            slug: 'old',
            title: 'Old',
            status: 'retired',
          }),
        ]}
        minLive={12}
        canEdit
        failed={false}
      />,
    );
    expect(html).toContain('Make live');
    // Only the draft row has a replacement choice (and its Retire button).
    expect((html.match(/No replacement/g) ?? []).length).toBe(1);
    expect(html).toContain('2 nodes, 0 live');
  });

  it('tagging: says suggestions are not set up, lists Tatva AI-read values with Confirm for Ops only', async () => {
    const queue = {
      suggestions: 'not_set_up',
      data: [
        {
          item_id: '00000000-0000-4000-8000-000000000001',
          collection_id: '00000000-0000-4000-8000-0000000000c1',
          collection_title: 'Kitchens',
          title: 'A sage kitchen',
          file_id: null,
          node_ids: [],
          ai_read_keys: ['countertop'],
          ai_read_values: [{ key: 'countertop', value: 'Quartz' }],
          suggestions: [],
        },
      ],
    };
    adminGet.mockReturnValueOnce(ok(queue));
    const html = renderToStaticMarkup(await TaggingPage());
    expect(html).toContain('Suggestions not set up yet.');
    expect(html).toContain('Suggestion for countertop: Quartz');
    expect(html).toContain('Confirm countertop');
    role.current = 'support';
    adminGet.mockReturnValueOnce(ok(queue));
    expect(renderToStaticMarkup(await TaggingPage())).not.toContain('Confirm countertop');
  });

  it('ingestion: says no licensed provider is on file and has no Start import', async () => {
    adminGet.mockReturnValueOnce(
      ok({ sources: [], provider: 'fixture_only', imports_allowed: false }),
    );
    const html = renderToStaticMarkup(await IngestionPage());
    expect(html).toContain('No licensed provider is on file.');
    expect(html).toContain('No sources registered.');
    expect(html).not.toMatch(/Start import/);
  });

  it('expiry: hidden and expiring rows', () => {
    const html = renderToStaticMarkup(
      <views.ExpiryView
        list={{
          warning_days: 30,
          data: [
            {
              item_id: '00000000-0000-4000-8000-000000000001',
              collection_id: '00000000-0000-4000-8000-0000000000c1',
              collection_title: 'K',
              title: 'Ends soon',
              expires_at: T,
              state: 'expiring',
            },
            {
              item_id: '00000000-0000-4000-8000-000000000002',
              collection_id: '00000000-0000-4000-8000-0000000000c1',
              collection_title: 'K',
              title: 'Gone',
              expires_at: null,
              state: 'hidden',
            },
          ],
        }}
      />,
    );
    expect(html).toContain('next 30 days');
    expect(html).toContain('Hidden now');
    expect(html).toContain('Expiring');
  });
});

describe('reorder without dragging (WCAG 2.5.7)', () => {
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

  it('Move down and a typed position change the order, and Save order appears', () => {
    act(() =>
      root.render(<BuilderItems collectionId="c" items={[item(1), item(2), item(3)]} canEdit />),
    );
    const order = () =>
      [...host.querySelectorAll('[data-item]')].map((li) =>
        li.getAttribute('data-item')!.slice(-1),
      );
    expect(order()).toEqual(['1', '2', '3']);
    const saves = () =>
      [...host.querySelectorAll('button')].filter((b) => b.textContent === 'Save order').length;
    const before = saves();
    const down = host.querySelector<HTMLButtonElement>('button[aria-label="Move Design 1 down"]')!;
    act(() => down.click());
    expect(order()).toEqual(['2', '1', '3']);
    expect(saves()).toBe(before + 1);
    const pos = host.querySelectorAll<HTMLInputElement>('input[type="number"]')[2]!;
    // eslint-disable-next-line @typescript-eslint/unbound-method -- the standard way to set a React-controlled input value in a test
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(pos, '1');
      pos.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(order()).toEqual(['3', '2', '1']);
    const undo = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Undo')!;
    act(() => undo.click());
    expect(order()).toEqual(['1', '2', '3']);
  });
});

describe('drag to reorder and item details (G-06 gaps)', () => {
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
  const order = () =>
    [...host.querySelectorAll('[data-item]')].map((li) => li.getAttribute('data-item')!.slice(-1));
  const key = (el: Element, k: string) =>
    act(() => {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    });

  it("moves by index and finds the drop row from the rows' middles", () => {
    expect(moveTo(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveTo(['a', 'b', 'c'], 2, -5)).toEqual(['c', 'a', 'b']);
    expect(moveTo(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']);
    // Rows at 10, 30, 50: dragging the first below the middle of the second lands it second.
    expect(dropIndex([10, 30, 50], 35, 0)).toBe(1);
    expect(dropIndex([10, 30, 50], 60, 0)).toBe(2);
    expect(dropIndex([10, 30, 50], 5, 2)).toBe(0);
  });

  it('the keyboard drag: Space picks up, arrows move, Space drops; Escape puts it back', () => {
    act(() =>
      root.render(<BuilderItems collectionId="c" items={[item(1), item(2), item(3)]} canEdit />),
    );
    const handle = () => host.querySelectorAll<HTMLButtonElement>('[data-testid="drag-handle"]');
    expect(handle()).toHaveLength(3);
    key(handle()[0]!, ' ');
    expect(handle()[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[role="status"]')!.textContent).toContain('picked up');
    key(handle()[0]!, 'ArrowDown');
    expect(order()).toEqual(['2', '1', '3']);
    key(handle()[1]!, 'ArrowDown');
    expect(order()).toEqual(['2', '3', '1']);
    key(handle()[2]!, ' ');
    expect(host.querySelector('[role="status"]')!.textContent).toContain('dropped at number 3');
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Save order')).toBe(
      true,
    );
    key(handle()[0]!, ' ');
    key(handle()[0]!, 'ArrowDown');
    expect(order()).toEqual(['3', '2', '1']);
    key(handle()[1]!, 'Escape');
    expect(order()).toEqual(['2', '3', '1']);
  });

  it('Support sees no drag handle and no details form', () => {
    act(() =>
      root.render(<BuilderItems collectionId="c" items={[item(1), item(2)]} canEdit={false} />),
    );
    expect(host.querySelectorAll('[data-testid="drag-handle"]')).toHaveLength(0);
    expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Edit details')).toBe(
      false,
    );
  });

  it('the details form sends only changed values as staff values, null to clear, and nodes when changed', () => {
    const it0 = {
      node_ids: ['n1'],
      spec: {
        countertop: { value: 'Quartz', state: 'stated' as const },
        layout: { value: 'l-shaped', state: 'staff' as const },
        room_size: { value: '12 x 10 ft', state: 'ai_read' as const, band: 'medium' },
      },
    };
    const same = {
      countertop: { value: 'Quartz', band: '' },
      layout: { value: 'l-shaped', band: '' },
      room_size: { value: '12 x 10 ft', band: 'medium' },
    };
    expect(specPatch(it0, ['n1'], same)).toEqual({});
    expect(
      specPatch(it0, ['n1', 'n2'], {
        ...same,
        layout: { value: '', band: '' },
        room_size: { value: '12 x 10 ft', band: 'large' },
        sink: { value: ' Single bowl ', band: '' },
      }),
    ).toEqual({
      node_ids: ['n1', 'n2'],
      spec: {
        layout: null,
        room_size: { value: '12 x 10 ft', state: 'staff', band: 'large' },
        sink: { value: 'Single bowl', state: 'staff' },
      },
    });
  });

  it("Edit details opens the form with the item's current values and their state", () => {
    const it1 = { ...item(1), spec: { countertop: { value: 'Quartz', state: 'stated' as const } } };
    act(() => root.render(<BuilderItems collectionId="c" items={[it1]} canEdit nodes={[]} />));
    const open = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Edit details',
    )!;
    act(() => open.click());
    const form = host.querySelector('[data-testid="spec-form"]')!;
    expect(
      form.querySelector<HTMLInputElement>(
        'input#spec-00000000-0000-4000-8000-000000000001-countertop',
      )!.value,
    ).toBe('Quartz');
    expect(form.textContent).toContain('Stated by the source');
    // The shared Button marks disabled with aria-disabled (06 section 12.7), not the attribute.
    expect(
      [...form.querySelectorAll('button')]
        .find((b) => b.textContent === 'Save details')!
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });
});
