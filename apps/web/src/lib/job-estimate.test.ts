import type { Estimate, EstimateLine, EstimateStaleness, EstimateSummary } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { firstVersion, planChangeLines, roomsOf, shownVersions, totalsOf } from './job-estimate';

const line = (room: string | null, label: string) => ({ room, label }) as EstimateLine;
const summary = (version: number, status: EstimateSummary['status']) =>
  ({ version, status }) as EstimateSummary;
const estimate = (o: Partial<Estimate> = {}) =>
  ({
    status: 'sent',
    gst_mode: null,
    gst_rate_percent: null,
    subtotal_paise: 10_000_000,
    gst_paise: null,
    total_paise: 10_000_000,
    ...o,
  }) as Estimate;

describe('MVP-T28 web estimate helpers', () => {
  it('groups lines by room in first-seen order, with no room under "Whole job"', () => {
    const g = roomsOf([
      line('Kitchen', 'a'),
      line(null, 'b'),
      line('Living', 'c'),
      line('Kitchen', 'd'),
    ]);
    expect(g.map((x) => [x.room, x.lines.map((l) => l.label)])).toEqual([
      ['Kitchen', ['a', 'd']],
      ['Whole job', ['b']],
      ['Living', ['c']],
    ]);
  });

  it('lists versions newest first and never shows a draft', () => {
    const v = shownVersions([summary(1, 'declined'), summary(3, 'draft'), summary(2, 'sent')]);
    expect(v.map((s) => s.version)).toEqual([2, 1]);
    expect(firstVersion(null, [summary(1, 'declined'), summary(2, 'sent')])).toBe(2);
    expect(firstVersion({ version: 1 }, [summary(1, 'declined'), summary(2, 'sent')])).toBe(1);
    expect(firstVersion(null, [summary(1, 'draft')])).toBeNull();
  });

  it('writes the totals as the phone does: GST "Not added", or the rate and amount', () => {
    expect(totalsOf(estimate(), 'Ankit')).toEqual([
      ['Subtotal', '₹1,00,000'],
      ['GST', 'Not added'],
      ['Estimate total', '₹1,00,000'],
    ]);
    const withGst = estimate({
      status: 'accepted',
      gst_mode: 'exclusive',
      gst_rate_percent: 18,
      gst_paise: 1_800_000,
      total_paise: 11_800_000,
    });
    expect(totalsOf(withGst, 'Ankit')).toEqual([
      ['Subtotal', '₹1,00,000'],
      ['GST at 18%, added by Ankit', '₹18,000'],
      ['Agreed amount', '₹1,18,000'],
    ]);
  });

  it('lists what changed in the plan, quantities first then codes', () => {
    const s = {
      stale: true,
      changed: [{ label: 'Skirting', old_quantity: 40, new_quantity: 44, unit: 'rft' }],
      removed: [{ label: 'Pelmet', old_quantity: 6, new_quantity: null, unit: 'rft' }],
      added: [],
      spec_changed: [{ label: 'Laminate', old_code: 'L-1', new_code: 'L-2' }],
    } as unknown as EstimateStaleness;
    expect(planChangeLines(s)).toEqual([
      'Skirting: 40 rft before, 44 rft now',
      'Pelmet: 6 rft before, none rft now',
      'Laminate: code L-1 before, L-2 now',
    ]);
  });
});
