import type { AdminFeatureFlag, AdminAiProvider } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DataTable } from '@/components/ui/DataTable';
import { navFor } from '@/components/admin/nav';
import {
  FEATURES_COPY,
  NEED_LABEL,
  flagColumns,
  providerColumns,
  whyText,
} from './(app)/features/columns';

const html = (ui: ReactElement) =>
  renderToStaticMarkup(ui)
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

const flag = (over: Partial<AdminFeatureFlag> = {}): AdminFeatureFlag => ({
  id: 'photo_analysis',
  title: 'Room photo reading',
  area: 'Room photo and Tatva AI',
  brief: true,
  built: true,
  note: 'Reads a room photo.',
  backing: ['ai.capabilities#room_analysis'],
  follows: null,
  requires: ['ai', 'room_upload'],
  defaults: { local: true, staging: true, production: false },
  override: null,
  here: { state: 'not_set_up', source: 'environment', missing: ['ai_key'] },
  last_change: null,
  ...over,
});

const byId = new Map([
  ['ai', 'Tatva AI area'],
  ['room_upload', 'Room photo upload'],
  ['design_canvas', 'Room designer'],
]);

describe('EC-A-01 Feature status (EC-003)', () => {
  it('shows each flag with its state here, what is missing, and its default per environment', () => {
    const out = html(
      <DataTable
        caption={FEATURES_COPY.caption}
        columns={flagColumns(byId)}
        rows={[flag()]}
        rowKey={(f) => f.id}
        empty={{ kind: 'cleared', title: '' }}
      />,
    );
    expect(out).toContain('Room photo reading');
    expect(out).toContain('Not set up yet');
    expect(out).toContain(NEED_LABEL.ai_key);
    expect(out).toContain('Environment default');
    expect(out).toContain('No change recorded');
    // Local, staging, production.
    expect(out.match(/<td[^>]*>On<\/td>/g)?.length).toBe(2);
    expect(out.match(/<td[^>]*>Off<\/td>/g)?.length).toBe(1);
    expect(out).not.toMatch(/—/);
  });

  it('says why: a follower names what it follows, an off parent is named, an override says which way', () => {
    expect(
      whyText(
        flag({ follows: 'design_canvas', here: { state: 'on', source: 'follows', missing: [] } }),
        byId,
      ),
    ).toBe('Follows another feature: Room designer');
    expect(whyText(flag({ here: { state: 'off', source: 'requires', missing: [] } }), byId)).toBe(
      'Needs a feature that is off: Tatva AI area, Room photo upload',
    );
    expect(
      whyText(
        flag({ override: false, here: { state: 'off', source: 'override', missing: [] } }),
        byId,
      ),
    ).toBe('Staff override (Off)');
  });

  it('EC-A-10: providers show yes or no for a key, never a value', () => {
    const rows: AdminAiProvider[] = [
      {
        name: 'gemini',
        key_configured: true,
        adapter_built: false,
        allowed_here: false,
        enabled_in_settings: false,
        used_by: [],
      },
      {
        name: 'fake',
        key_configured: null,
        adapter_built: true,
        allowed_here: false,
        enabled_in_settings: true,
        used_by: ['room_analysis'],
      },
    ];
    const out = html(
      <DataTable
        caption={FEATURES_COPY.providersCaption}
        columns={providerColumns()}
        rows={rows}
        rowKey={(p) => p.name}
        empty={{ kind: 'cleared', title: '' }}
      />,
    );
    expect(out).toContain('Google Gemini');
    expect(out).toContain('Fake (automated tests only)');
    expect(out).toContain('No key needed');
    expect(out).toContain('room_analysis');
  });

  it('every staff role finds Feature status and Suppliers (EC-004) under Ecosystem', () => {
    for (const role of ['ops', 'support', 'super_admin'] as const) {
      const group = navFor(role).find((g) => g.label === 'Ecosystem');
      // SI-008: Spatial calibration is Super admin only (it gates the assessment wording).
      const expected =
        role === 'super_admin'
          ? ['/features', '/suppliers', '/vastu', '/spatial']
          : ['/features', '/suppliers', '/vastu'];
      expect(group?.items.map((i) => i.href)).toEqual(expected);
    }
  });
});
