import type {
  AdminStudioCandidate,
  AdminStudioCategory,
  AdminStudioDesign,
} from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/studio',
  useSearchParams: () => new URLSearchParams(),
}));

const { ToastProvider } = await import('@/components/ui/Toast');
const { designColumns, candidateColumns, categoryColumns, DesignStatus } =
  await import('./(app)/studio/columns');
const { DesignRowActions, MakeDesign, AddCategory, CategoryRowActions, retireCategoryBody } =
  await import('./(app)/studio/StudioDialogs');
const model = await import('@/lib/studio-model');
const { ADMIN_NAV, navFor } = await import('@/components/admin/nav');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(<ToastProvider>{ui}</ToastProvider>)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const category = (over: Partial<AdminStudioCategory> = {}): AdminStudioCategory => ({
  id: id(1),
  slug: 'living-rooms',
  name: 'Living rooms',
  descriptor: 'Sitting rooms and family spaces.',
  room_types: ['living'],
  status: 'active',
  sort_order: 10,
  designs_count: 3,
  published_count: 2,
  updated_at: '2026-11-03T05:00:00.000Z',
  ...over,
});

const design = (over: Partial<AdminStudioDesign> = {}): AdminStudioDesign => ({
  id: id(11),
  status: 'draft',
  title: 'Lime plaster living room',
  summary: 'Warm walls and a low cane bench.',
  category: { id: id(1), slug: 'living-rooms', name: 'Living rooms', status: 'active' },
  portfolio_image_id: id(12),
  eligible: true,
  project_title: 'Courtyard bungalow',
  professional_name: 'Kavya Interiors',
  room_type: 'living',
  is_seed: false,
  published_at: null,
  updated_at: '2026-11-03T05:00:00.000Z',
  ...over,
});

const candidate = (over: Partial<AdminStudioCandidate> = {}): AdminStudioCandidate => ({
  portfolio_image_id: id(21),
  project_title: 'Kitchen in Sector 56',
  professional_name: 'Sharma Woodworks',
  room_type: 'kitchen',
  caption: 'Olive shutters',
  published_at: '2026-10-30T05:00:00.000Z',
  ...over,
});

describe('Studio console model (TC2.4)', () => {
  it('views, tabs and counts in plain words', () => {
    expect(model.studioView('categories')).toBe('categories');
    expect(model.studioView('nope')).toBe('designs');
    expect(model.STUDIO_VIEWS.map((v) => v.label)).toEqual([
      'Designs',
      'Add from Ideas',
      'Categories',
    ]);
    expect(model.designTab('hidden')).toBe('hidden');
    expect(model.designTab(undefined)).toBe('all');
    expect(model.designsText(1)).toBe('1 design');
    expect(model.designsText(4)).toBe('4 designs');
    expect(model.categoriesText(1)).toBe('1 category');
    expect(model.roomText('pooja')).toBe('Pooja room');
    expect(model.roomText(null)).toBe('Not set');
    expect(model.roomsText([])).toBe('Any room');
    expect(model.roomsText(['kitchen', 'dining'])).toBe('Kitchen, Dining');
  });

  it('the nav lists Studio in Platform after Styles, for Operations and Support', () => {
    const platform = ADMIN_NAV.find((g) => g.label === 'Platform')!;
    const labels = platform.items.map((i) => i.label);
    expect(labels.indexOf('Studio')).toBe(labels.indexOf('Styles') + 1);
    for (const role of ['ops', 'support'] as const) {
      const items = navFor(role).flatMap((g) => g.items);
      expect(items.some((i) => i.href === '/studio')).toBe(true);
    }
  });
});

describe('Studio designs (TC2.4)', () => {
  it('columns: title, category, maker, room, status, in Ideas and published date', () => {
    const c = designColumns(null);
    expect(c.map((x) => x.key)).toEqual([
      'title',
      'category',
      'professional',
      'room',
      'status',
      'eligible',
      'published',
    ]);
    const eligible = c.find((x) => x.key === 'eligible')!;
    expect(eligible.render(design())).toBe('Yes');
    expect(eligible.render(design({ eligible: false }))).toBe('Left Ideas');
    expect(c.find((x) => x.key === 'published')!.render(design())).toBe('Not yet');
    expect(c.find((x) => x.key === 'room')!.render(design())).toBe('Living room');
    expect(designColumns(() => null).map((x) => x.key)).toContain('actions');
  });

  it('status pills read Draft, Published and Hidden', () => {
    expect(html(<DesignStatus status="draft" />)).toContain('Draft');
    expect(html(<DesignStatus status="published" />)).toContain('Published');
    expect(html(<DesignStatus status="hidden" />)).toContain('Hidden');
  });

  it('a draft offers Edit and Publish; a published design offers Edit and Hide', () => {
    const draft = html(<DesignRowActions design={design()} categories={[category()]} canAct />);
    expect(draft).toContain('aria-label="Edit Lime plaster living room"');
    expect(draft).toContain('aria-label="Publish Lime plaster living room"');
    expect(draft).not.toContain('aria-label="Hide');
    const live = html(
      <DesignRowActions
        design={design({ status: 'published', published_at: '2026-11-03T05:00:00.000Z' })}
        categories={[category()]}
        canAct
      />,
    );
    expect(live).toContain('aria-label="Hide Lime plaster living room"');
    expect(live).not.toContain('aria-label="Publish');
  });

  it('no Publish while the photo is out of Ideas or the category is not active', () => {
    const out = html(
      <DesignRowActions design={design({ eligible: false })} categories={[]} canAct />,
    );
    expect(out).not.toContain('aria-label="Publish');
    expect(out).toContain('Photo left Ideas');
    const draftCategory = html(
      <DesignRowActions
        design={design({ category: { ...design().category, status: 'draft' } })}
        categories={[]}
        canAct
      />,
    );
    expect(draftCategory).not.toContain('aria-label="Publish');
    expect(draftCategory).toContain('Category not published');
  });

  it('Support sees the controls locked with the role line', () => {
    const support = html(
      <DesignRowActions design={design()} categories={[category()]} canAct={false} />,
    );
    expect(support).toContain('aria-disabled="true"');
    expect(support).toContain('Requires Ops role');
  });
});

describe('Add from Ideas (TC2.4)', () => {
  it('columns: project, maker, room, caption', () => {
    const c = candidateColumns(null);
    expect(c.map((x) => x.key)).toEqual(['project', 'professional', 'room', 'caption']);
    expect(c.find((x) => x.key === 'caption')!.render(candidate({ caption: null }))).toBe(
      'No caption',
    );
    expect(
      c.find((x) => x.key === 'professional')!.render(candidate({ professional_name: null })),
    ).toBe('No name yet');
  });

  it('"Make a design" names the project; locked for Support', () => {
    expect(html(<MakeDesign candidate={candidate()} categories={[category()]} canAct />)).toContain(
      'aria-label="Make a design from Kitchen in Sector 56"',
    );
    const support = html(
      <MakeDesign candidate={candidate()} categories={[category()]} canAct={false} />,
    );
    expect(support).toContain('aria-disabled="true"');
    expect(support).toContain('Requires Ops role');
  });
});

describe('Studio categories (TC2.4)', () => {
  it('columns: name, slug, rooms, status, designs, published, order', () => {
    const c = categoryColumns(null);
    expect(c.map((x) => x.key)).toEqual([
      'name',
      'slug',
      'rooms',
      'status',
      'designs',
      'published',
      'order',
    ]);
    expect(c.find((x) => x.key === 'rooms')!.render(category({ room_types: [] }))).toBe('Any room');
  });

  it('Publish and Retire are Super admin controls; Operations edit', () => {
    const draft = html(
      <CategoryRowActions category={category({ status: 'draft' })} canAct canPublish />,
    );
    expect(draft).toContain('aria-label="Edit Living rooms"');
    expect(draft).toContain('aria-label="Publish Living rooms"');
    const ops = html(<CategoryRowActions category={category()} canAct canPublish={false} />);
    expect(ops).toContain('aria-label="Edit Living rooms"');
    expect(ops).toContain('aria-label="Retire Living rooms"');
    expect(ops).toContain('Requires Super admin role');
    const retired = html(
      <CategoryRowActions category={category({ status: 'inactive' })} canAct canPublish />,
    );
    expect(retired).not.toContain('<button');
    const support = html(
      <CategoryRowActions category={category()} canAct={false} canPublish={false} />,
    );
    expect(support).not.toContain('aria-label="Edit Living rooms"');
  });

  it('retire copy names the published designs that block it', () => {
    expect(retireCategoryBody(category({ published_count: 0 }))).toContain(
      'It leaves the Studio chips.',
    );
    expect(retireCategoryBody(category({ published_count: 1 }))).toContain(
      'Hide or move its 1 published design first.',
    );
    expect(retireCategoryBody(category({ published_count: 2 }))).toContain(
      'Hide or move its 2 published designs first.',
    );
  });

  it('Add category for Operations; locked with the role line otherwise', () => {
    expect(html(<AddCategory canAdd />)).toContain('Add category');
    expect(html(<AddCategory canAdd={false} />)).toContain('Requires Ops role');
  });
});
