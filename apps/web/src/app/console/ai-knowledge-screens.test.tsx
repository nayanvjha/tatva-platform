import type { AdminKnowledgeRow } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/ai/knowledge',
  useSearchParams: () => new URLSearchParams(),
}));

const { KnowledgeCard, KnowledgeBook } = await import('@/components/admin/ai/KnowledgeBook');
const { ToastProvider } = await import('@/components/ui/Toast');
const model = await import('@/lib/ai-knowledge-model');
const { findNavItem } = await import('@/components/admin/nav');

/** AI3-04 staff Tatva AI knowledge page (`/console/ai/knowledge`). */
const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

const row = (over: Partial<AdminKnowledgeRow> = {}): AdminKnowledgeRow => ({
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'material',
  key: 'oak',
  region: null,
  version: 1,
  title: 'Oak',
  body: 'Oak: matte or oiled finish. Use for storage fronts, bed frame, side tables.',
  value: {},
  basis: 'assumption',
  source_id: 'packages/core/src/design-knowledge.ts#MATERIAL_CARDS.oak',
  tags: ['material', 'oak'],
  room_types: [],
  styles: [],
  materials: ['oak'],
  budget_band: 'mid',
  status: 'active',
  source_kind: 'seed',
  reviewed_by: null,
  reviewed_at: null,
  updated_at: '2026-11-27T10:00:00.000Z',
  ...over,
});

describe('Tatva AI knowledge model', () => {
  it('offers one next step, and only Super admin goes past tested', () => {
    expect(model.knowledgeNextAction(row({ status: 'draft' }), 'ops')).toEqual({
      to: 'tested',
      label: 'Mark tested',
    });
    expect(model.knowledgeNextAction(row({ status: 'tested' }), 'ops')).toBeNull();
    expect(model.knowledgeNextAction(row({ status: 'tested' }), 'super_admin')?.to).toBe(
      'approved',
    );
    expect(model.knowledgeNextAction(row({ status: 'active' }), 'super_admin')?.to).toBe('retired');
    expect(model.knowledgeNextAction(row({ status: 'retired' }), 'super_admin')).toBeNull();
    expect(model.knowledgeNextAction(row({ status: 'draft' }), 'support')).toBeNull();
  });

  it('labels, words filters and refusals', () => {
    expect(model.knowledgeLabel(row())).toBe('material/oak@v1');
    expect(model.knowledgeLabel(row({ region: 'IN-HR', version: 3 }))).toBe(
      'material/oak:IN-HR@v3',
    );
    expect(model.knowledgeFiltersText(row())).toBe('Materials: oak. Budget band: mid.');
    expect(model.knowledgeFiltersText(row({ materials: [], budget_band: null }))).toBe('');
    expect(model.knowledgeRefusalText('not_draft')).toContain('Only a draft');
    expect(model.knowledgeRefusalText('standard_text')).toContain('Tatva wording only');
    expect(model.knowledgeRefusalText('other')).toBe(model.AI_KNOWLEDGE_COPY.saveFailed);
  });
});

describe('KnowledgeCard and KnowledgeBook', () => {
  it('draws the note, its status, basis, source and the next step for the role', () => {
    const sup = html(<KnowledgeCard row={row({ status: 'approved' })} role="super_admin" />);
    expect(sup).toContain('Oak');
    expect(sup).toContain('Approved');
    expect(sup).toContain('material/oak@v1, Material, basis assumption');
    expect(sup).toContain('Source: packages/core/src/design-knowledge.ts');
    expect(sup).toContain('Make active');
    expect(html(<KnowledgeCard row={row({ status: 'approved' })} role="ops" />)).not.toContain(
      'Make active',
    );
    expect(
      html(<KnowledgeCard row={row({ source_kind: 'ai', status: 'draft' })} role="ops" />),
    ).toContain('suggested by Tatva AI');
  });

  it('edits a draft, offers a new version past draft, and links versions from the list', () => {
    const draft = html(
      <ToastProvider>
        <KnowledgeBook
          rows={[row({ status: 'draft', version: 2 })]}
          role="ops"
          versionsOf="material/oak"
        />
      </ToastProvider>,
    );
    expect(draft).toContain('Edit draft v2');
    expect(draft).toContain('Save draft');
    const active = html(
      <ToastProvider>
        <KnowledgeBook rows={[row()]} role="ops" versionsOf="material/oak" />
      </ToastProvider>,
    );
    expect(active).toContain('New draft version');
    expect(active).toContain('Note (Tatva wording only)');
    const list = html(
      <ToastProvider>
        <KnowledgeBook rows={[row()]} role="ops" />
      </ToastProvider>,
    );
    expect(list).not.toContain('New draft version');
    expect(list).toContain('href="/ai/knowledge?kind=material&key=oak"');
    expect(
      html(<KnowledgeCard row={row({ region: 'IN-HR' })} role="ops" showVersionsLink />),
    ).toContain('href="/ai/knowledge?kind=material&key=oak&region=IN-HR"');
  });

  it('is in the console navigation', () => {
    expect(findNavItem('/ai/knowledge')).toMatchObject({
      label: 'Tatva AI knowledge',
      roles: ['ops'],
    });
  });
});
