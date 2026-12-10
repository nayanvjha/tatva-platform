import { describe, expect, it } from 'vitest';
import { weeklyKpiCsv, weeklyKpiFileName, type WeeklyKpiRow } from './weekly-kpi';

const row = (week_start: string, n: number): WeeklyKpiRow => ({
  week_start,
  signed_in: n,
  new_members: n + 1,
  home_projects: n + 2,
  plans: n + 3,
  enquiries: n + 4,
  estimates_sent: n + 5,
  estimates_accepted: n + 6,
});

describe('weekly KPI CSV (MVP-T34)', () => {
  it('writes the header in funnel order and one line per week', () => {
    const csv = weeklyKpiCsv([row('2026-11-30', 0), row('2026-12-07', 10)]);
    expect(csv.split('\r\n')).toEqual([
      'Week starting (Monday, India time),Members signed in,New members,Home projects created,Plans created,Enquiries sent,Estimates sent,Estimates accepted',
      '2026-11-30,0,1,2,3,4,5,6',
      '2026-12-07,10,11,12,13,14,15,16',
      '',
    ]);
  });

  it('writes only the header when there are no weeks', () => {
    expect(weeklyKpiCsv([]).split('\r\n')).toHaveLength(2);
    expect(weeklyKpiFileName([])).toBe('tatva-weekly-kpi.csv');
  });

  it('refuses anything that is not a date or a whole count', () => {
    expect(() => weeklyKpiCsv([{ ...row('2026-12-07', 1), week_start: '=cmd()' }])).toThrow();
    expect(() => weeklyKpiCsv([{ ...row('2026-12-07', 1), plans: 1.5 }])).toThrow();
    expect(() => weeklyKpiCsv([{ ...row('2026-12-07', 1), enquiries: -1 }])).toThrow();
  });

  it('names the file by its first and last week', () => {
    expect(weeklyKpiFileName([row('2026-11-16', 0), row('2026-12-07', 0)])).toBe(
      'tatva-weekly-kpi-2026-11-16-to-2026-12-07.csv',
    );
  });
});
