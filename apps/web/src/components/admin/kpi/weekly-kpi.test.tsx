// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN_NAV } from '../nav';
import { kpiRange, WeeklyKpi } from './WeeklyKpi';

/** MVP-T34: the weekly funnel page body, its CSV download and its place in the Ops nav. */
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

const week = (week_start: string, n: number) => ({
  week_start,
  signed_in: n,
  new_members: n + 1,
  home_projects: n + 2,
  plans: n + 3,
  enquiries: n + 4,
  estimates_sent: n + 5,
  estimates_accepted: n + 6,
});
const kpi = {
  weeks: [week('2026-11-30', 0), week('2026-12-07', 10)],
  timezone: 'Asia/Kolkata' as const,
  generated_at: '2026-12-10T06:30:00.000Z',
};

describe('weekly funnel (MVP-T34)', () => {
  it('is in the nav for ops only', () => {
    const items = ADMIN_NAV.flatMap((g) => g.items);
    expect(items.find((i) => i.href === '/ops/kpi')?.roles).toEqual(['ops']);
  });

  it('draws one row per week and a CSV download of the same counts', () => {
    act(() => root.render(<WeeklyKpi kpi={kpi} weeks={8} />));
    const rows = [...host.querySelectorAll('tbody tr')].map((r) =>
      [...r.children].map((c) => c.textContent),
    );
    expect(rows).toEqual([
      ['2026-11-30', '0', '1', '2', '3', '4', '5', '6'],
      ['2026-12-07', '10', '11', '12', '13', '14', '15', '16'],
    ]);
    const a = host.querySelector<HTMLAnchorElement>('[data-testid="kpi-download"]')!;
    expect(a.getAttribute('download')).toBe('tatva-weekly-kpi-2026-11-30-to-2026-12-07.csv');
    const csv = decodeURIComponent(a.getAttribute('href')!.split(',').slice(1).join(','));
    expect(csv).toContain('\r\n2026-12-07,10,11,12,13,14,15,16\r\n');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('8 weeks');
    expect(host.textContent).toContain('India time');
  });

  it('draws the header only when there are no weeks', () => {
    act(() => root.render(<WeeklyKpi kpi={{ ...kpi, weeks: [] }} weeks={13} />));
    expect(host.querySelectorAll('tbody tr')).toHaveLength(0);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('13 weeks');
  });

  it('reads only the offered ranges from the address', () => {
    expect(kpiRange('26')).toBe(26);
    expect(kpiRange(['13', '8'])).toBe(13);
    expect(kpiRange('5')).toBe(8);
    expect(kpiRange('abc')).toBe(8);
    expect(kpiRange(undefined)).toBe(8);
  });
});
