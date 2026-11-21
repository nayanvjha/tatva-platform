import { vastuRuleCatalogue, vastuWordingOk } from '@tatva/design';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { navFor } from '@/components/admin/nav';
import { DataTable } from '@/components/ui/DataTable';
import { VASTU_RULES_COPY, vastuRuleColumns, vastuTraditionLabel } from './(app)/vastu/columns';

/** EC-A-08 Vastu rules (EC-015, D-EC-1503): the read-only rule table. */

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

const table = (rows = vastuRuleCatalogue(), state: 'ready' | 'loading' = 'ready') =>
  html(
    <DataTable
      caption={VASTU_RULES_COPY.caption}
      columns={vastuRuleColumns()}
      rows={rows}
      rowKey={(r) => r.id}
      state={state}
      empty={{ kind: 'cleared', title: VASTU_RULES_COPY.empty }}
    />,
  );

describe('EC-A-08 Vastu rules', () => {
  it('every staff role finds it under Ecosystem', () => {
    for (const role of ['ops', 'support', 'super_admin'] as const) {
      const group = navFor(role).find((g) => g.label === 'Ecosystem');
      expect(group?.items.find((i) => i.href === '/vastu')?.screen).toBe('EC-A-08');
    }
  });

  it('lists each rule with id, room, direction, tradition, source and explanation', () => {
    const rows = vastuRuleCatalogue();
    const out = table(rows);
    for (const h of [
      'Rule',
      'Status',
      'Room or element',
      'Direction',
      'Explanation for the homeowner',
      'Tradition and sources',
    ])
      expect(out).toContain(h);
    const kitchen = rows.find((r) => r.id === 'VR-ROOM-05')!;
    expect(out).toContain('VR-ROOM-05');
    expect(out).toContain(kitchen.source_lines[0]!);
    expect(out).toContain(kitchen.explanation);
    expect(out).toContain('the south-east or north-west');
    expect(out).toContain('In use');
    if (rows.some((r) => r.status === 'proposed')) expect(out).toContain('Proposed, not in use');
  });

  it('the page words name the tradition, stay read only and end with the guidance line', () => {
    expect(vastuTraditionLabel()).toBe('Popular practice from dated guides');
    expect(VASTU_RULES_COPY.guidance).toBe(
      'Vastu is traditional guidance. It is not a building rule or an engineering check.',
    );
    for (const s of [VASTU_RULES_COPY.intro, VASTU_RULES_COPY.readOnly, VASTU_RULES_COPY.guidance])
      expect(vastuWordingOk(s)).toBe(true);
    expect(JSON.stringify(VASTU_RULES_COPY)).not.toMatch(new RegExp(String.fromCharCode(0x2014)));
  });

  it('empty and loading states keep the real headers', () => {
    expect(table([])).toContain(VASTU_RULES_COPY.empty);
    expect(table([], 'loading')).toContain('Room or element');
  });
});
