import type { AdminIdeaRow, AdminReviewItem, AdminStyle, RemovalRequest } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/styles',
  useSearchParams: () => new URLSearchParams(),
}));

const { ToastProvider } = await import('@/components/ui/Toast');
const { styleColumns } = await import('./(app)/styles/columns');
const { AddStyle, StyleRowActions, retireBody } = await import('./(app)/styles/StyleDialogs');
const { ideaColumns, tagText } = await import('./(app)/ideas/columns');
const { ExclusionAction, TagChips } = await import('./(app)/ideas/IdeaActions');
const { removalColumns, RemovalStatusPill } = await import('./(app)/removal-requests/columns');
const { LogRemoval, RemovalRowActions } = await import('./(app)/removal-requests/RemovalDialogs');
const { imageColumns, DuplicateBadge } = await import('./(app)/images/columns');
const model = await import('@/lib/content-model');

const html = (ui: ReactElement) =>
  renderToStaticMarkup(<ToastProvider>{ui}</ToastProvider>)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const style = (over: Partial<AdminStyle> = {}): AdminStyle => ({
  id: id(1),
  slug: 'modern',
  name: 'Modern',
  descriptor: null,
  status: 'active',
  sort_order: 1,
  replacement_id: null,
  introduced_in: 3,
  retired_in: null,
  projects_count: 4,
  updated_at: '2026-10-20T05:00:00.000Z',
  ...over,
});

const idea = (over: Partial<AdminIdeaRow> = {}): AdminIdeaRow => ({
  portfolio_image_id: id(11),
  file_id: id(12),
  project_id: id(13),
  project_title: 'Kitchen in Sector 56',
  professional_id: id(14),
  professional_name: 'Sharma Woodworks',
  room_type: 'Kitchen',
  styles: ['Modern'],
  tags: [{ tag_id: id(15), name: 'Island', kind: 'feature', source: 'professional' }],
  excluded_at: null,
  ...over,
});

const removal = (over: Partial<RemovalRequest> = {}): RemovalRequest => ({
  id: id(21),
  target_kind: 'file',
  target_id: id(22),
  kind: 'rights_holder',
  reference: 'DMCA-7',
  received_at: '2026-10-20T04:00:00.000Z',
  due_at: '2026-10-23T04:00:00.000Z',
  acknowledge_due_at: '2026-10-21T04:00:00.000Z',
  acknowledged_at: null,
  resolved_at: null,
  resolution: null,
  resolution_note: null,
  status: 'open',
  overdue: false,
  staff_id: id(23),
  created_at: '2026-10-20T04:05:00.000Z',
  ...over,
});

describe('Styles (MB-6)', () => {
  it('columns: version blank for a draft, the replacement named for a retired style', () => {
    const rows = [
      style(),
      style({ id: id(2), name: 'Old', status: 'inactive', replacement_id: id(1) }),
    ];
    const c = styleColumns(null, rows);
    expect(c.map((x) => x.key)).toEqual([
      'name',
      'slug',
      'status',
      'projects',
      'version',
      'replacement',
    ]);
    const version = c.find((x) => x.key === 'version')!;
    expect(version.render(style({ status: 'draft' }))).toBe('');
    expect(c.find((x) => x.key === 'replacement')!.render(rows[1]!)).toBe('Modern');
  });

  it('Publish and Retire are Super admin controls; Operations see them locked', () => {
    const draft = html(
      <StyleRowActions style={style({ status: 'draft' })} active={[]} canPublish />,
    );
    expect(draft).toContain('aria-label="Publish Modern"');
    const ops = html(<StyleRowActions style={style()} active={[]} canPublish={false} />);
    expect(ops).toContain('aria-label="Retire Modern"');
    expect(ops).toContain('aria-disabled="true"');
    expect(ops).toContain('Requires Super admin role');
    const retired = html(
      <StyleRowActions style={style({ status: 'inactive' })} active={[]} canPublish />,
    );
    expect(retired).not.toContain('<button');
  });

  it('retire copy counts the projects that move', () => {
    expect(retireBody({ projects_count: 0 })).toContain('No project carries it');
    expect(retireBody({ projects_count: 1 })).toContain('1 project moves');
    expect(retireBody({ projects_count: 4 })).toContain('4 projects move');
  });

  it('Add style for Operations; locked with the role line otherwise', () => {
    expect(html(<AddStyle canAdd />)).toContain('Add style');
    expect(html(<AddStyle canAdd={false} />)).toContain('Requires Ops role');
  });

  it('tabs and counts', () => {
    expect(model.styleTab('draft')).toBe('draft');
    expect(model.styleTab('nope')).toBe('all');
    const counts = model.styleCounts([style(), style({ status: 'draft' })]);
    expect(counts).toEqual({ all: 2, active: 1, draft: 1, inactive: 0 });
    expect(model.stylesText(1)).toBe('1 style');
  });
});

describe('Ideas (MB-6)', () => {
  it('columns add "Excluded on" on the Excluded tab only', () => {
    const slots = { tags: tagText, actions: null };
    expect(ideaColumns(slots).map((c) => c.key)).not.toContain('excluded');
    expect(ideaColumns(slots, true).map((c) => c.key)).toContain('excluded');
    expect(tagText(idea({ tags: [] }))).toBe('No tags');
  });

  it('exclude or include, named with the project; tag remove control per tag', () => {
    expect(html(<ExclusionAction row={idea()} canAct />)).toContain(
      'aria-label="Exclude from Ideas: Kitchen in Sector 56"',
    );
    expect(
      html(<ExclusionAction row={idea({ excluded_at: '2026-10-20T00:00:00.000Z' })} canAct />),
    ).toContain('Include in Ideas');
    const support = html(<ExclusionAction row={idea()} canAct={false} />);
    expect(support).toContain('aria-disabled="true"');
    expect(html(<TagChips row={idea()} canAct />)).toContain('aria-label="Remove tag Island"');
    expect(html(<TagChips row={idea()} canAct={false} />)).not.toContain('aria-label="Remove tag');
  });
});

describe('Removal requests (MB-6)', () => {
  it('status pill: Open, Acknowledged, Overdue, and the outcome once resolved', () => {
    expect(html(<RemovalStatusPill request={removal()} />)).toContain('Open');
    expect(html(<RemovalStatusPill request={removal({ status: 'acknowledged' })} />)).toContain(
      'Acknowledged',
    );
    expect(html(<RemovalStatusPill request={removal({ overdue: true })} />)).toContain('Overdue');
    expect(
      html(<RemovalStatusPill request={removal({ status: 'resolved', resolution: 'removed' })} />),
    ).toContain('Removed');
  });

  it('columns: target and kind in words, the acknowledgement clock while unacknowledged', () => {
    const c = removalColumns(null);
    expect(c.find((x) => x.key === 'target')!.render(removal())).toBe('Image 00000000');
    const kind = html(<>{c.find((x) => x.key === 'kind')!.render(removal())}</>);
    expect(kind).toContain('Rights holder notice');
    expect(kind).toContain('Ref. DMCA-7');
    const due = c.find((x) => x.key === 'due')!;
    expect(html(<>{due.render(removal())}</>)).toContain('Acknowledge by');
    expect(
      html(<>{due.render(removal({ acknowledged_at: '2026-10-20T06:00:00.000Z' }))}</>),
    ).not.toContain('Acknowledge by');
  });

  it('row actions: Acknowledge only while open, nothing once resolved', () => {
    expect(html(<RemovalRowActions request={removal()} canAct />)).toContain('Acknowledge');
    const acked = html(<RemovalRowActions request={removal({ status: 'acknowledged' })} canAct />);
    expect(acked).not.toContain('>Acknowledge<');
    expect(acked).toContain('Resolve');
    expect(
      html(<RemovalRowActions request={removal({ status: 'resolved' })} canAct />),
    ).not.toContain('<button');
    expect(html(<LogRemoval canAdd={false} />)).toContain('Requires Ops role');
  });

  it('clock lines name the legal hours', () => {
    expect(model.CLOCK_LINE.government_order).toContain('3 hours');
    expect(model.CLOCK_LINE.ncii).toContain('2 hours');
    expect(model.removalTab('overdue')).toBe('overdue');
    expect(model.removalTab(undefined)).toBe('open');
  });
});

describe('Image review duplicates (MB-6)', () => {
  const item = (duplicate_of: AdminReviewItem['duplicate_of']): AdminReviewItem => ({
    file_id: id(31),
    purpose: 'portfolio',
    moderation_status: 'pending',
    owner_user_id: id(32),
    owner_name: 'Sharma Woodworks',
    width: 800,
    height: 600,
    created_at: new Date().toISOString(),
    project: null,
    duplicate_of,
  });

  it('"Exact copy" over "Looks similar"; no badge and no status without a hint', () => {
    expect(
      html(<DuplicateBadge item={item([{ file_id: id(1), kind: 'near', distance: 4 }])} />),
    ).toContain('Looks similar');
    expect(
      html(
        <DuplicateBadge
          item={item([
            { file_id: id(1), kind: 'near', distance: 4 },
            { file_id: id(2), kind: 'exact', distance: 0 },
          ])}
        />,
      ),
    ).toContain('Exact copy');
    const status = imageColumns(null).find((c) => c.key === 'status')!;
    expect(status.render(item([]))).toBeNull();
  });
});
