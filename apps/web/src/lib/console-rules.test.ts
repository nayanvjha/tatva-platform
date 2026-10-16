import type { AdminCategory, AdminLocality } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { safeNext, sessionEndFrom, signInHref } from './admin-paths';
import {
  AdminApiError,
  changedSince,
  clock,
  codeProblem,
  minutesText,
  signInProblem,
  WRONG_CODE,
  writeError,
  SAVE_FAILED,
} from './admin-client';
import {
  hrefWith,
  longDate,
  matches,
  pageOf,
  past24h,
  shortDate,
  timeOfDay,
  waitText,
} from './admin-list';
import {
  areaList,
  categoryList,
  categoriesText,
  localitiesText,
  registrationLabel,
  zonesOf,
} from './taxonomy-model';

describe('return route and session notices (ADM-01)', () => {
  it('accepts only same-origin console paths', () => {
    expect(safeNext('/categories?status=draft')).toBe('/categories?status=draft');
    expect(safeNext('//evil.example/x')).toBeNull();
    expect(safeNext('https://evil.example')).toBeNull();
    expect(safeNext('/\\evil.example')).toBeNull();
    expect(safeNext('/login?next=/x')).toBeNull();
    expect(safeNext('/setup-2fa')).toBeNull();
    expect(safeNext('/a\nb')).toBeNull();
    expect(safeNext(undefined)).toBeNull();
  });

  it('builds the sign-in address with the reason and the route', () => {
    expect(signInHref('idle', '/areas')).toBe('/login?ended=idle&next=%2Fareas');
    expect(signInHref(null, '/')).toBe('/login');
    expect(signInHref('absolute', '//evil')).toBe('/login?ended=absolute');
    expect(sessionEndFrom('revoked')).toBe('revoked');
    expect(sessionEndFrom('other')).toBeNull();
  });
});

describe('sign-in and code outcomes as the sheet words them', () => {
  const now = 1_000_000;
  it('ADM-01: one message for every credential failure; lock, rate limit, network, server', () => {
    expect(signInProblem(new AdminApiError('INVALID_CREDENTIALS'), now)).toEqual({
      kind: 'credentials',
      text: 'Email or password is incorrect.',
    });
    expect(signInProblem(new AdminApiError('STAFF_LOCKED', { retry_after_s: 872 }), now)).toEqual({
      kind: 'locked',
      until: now + 872_000,
    });
    expect(signInProblem(new AdminApiError('RATE_LIMITED', { retry_after_s: 600 }), now)).toEqual({
      kind: 'rate',
      text: 'Too many sign-in attempts from this network. Try again in 10 minutes.',
      until: now + 600_000,
    });
    expect(signInProblem(new AdminApiError('NETWORK'), now)).toMatchObject({
      text: "We couldn't reach Tatva. Check your connection and try again.",
    });
    expect(signInProblem(new AdminApiError('INTERNAL_ERROR'), now)).toMatchObject({
      kind: 'server',
      text: "We couldn't sign you in because of a problem on our side. Try again in a minute.",
    });
  });

  it('ADM-23: wrong, expired, locked, rate limited, failed', () => {
    expect(codeProblem(new AdminApiError('TOTP_INVALID'))).toEqual({ kind: 'wrong' });
    expect(codeProblem(new AdminApiError('CHALLENGE_EXPIRED'))).toEqual({ kind: 'expired' });
    expect(codeProblem(new AdminApiError('STAFF_LOCKED', { retry_after_s: 60 }), now)).toEqual({
      kind: 'locked',
      until: now + 60_000,
    });
    expect(codeProblem(new AdminApiError('RATE_LIMITED', {}), now)).toMatchObject({
      text: 'Too many attempts. Try again in 10 minutes.',
    });
    expect(codeProblem(new AdminApiError('NETWORK'))).toEqual({ kind: 'failed' });
    expect(WRONG_CODE).toBe(
      "That code didn't match. Check the time on your phone is set automatically and enter the newest code.",
    );
  });

  it('countdowns and minutes read as drawn', () => {
    expect(clock(872)).toBe('14:32');
    expect(clock(5)).toBe('0:05');
    expect(minutesText(60)).toBe('1 minute');
    expect(minutesText(null)).toBe('10 minutes');
  });

  it('a write that lost the race names who saved first; others read as save failed', () => {
    const err = new AdminApiError('INVALID_STATE', {
      reason: 'changed',
      changed_by: 'Ritu Malhotra',
      changed_at: '2026-10-05T09:35:00.000Z',
    });
    expect(changedSince(err)).toEqual({ by: 'Ritu Malhotra', at: '2026-10-05T09:35:00.000Z' });
    expect(changedSince(new AdminApiError('INVALID_STATE', { status: 'active' }))).toBeNull();
    expect(writeError(new AdminApiError('INTERNAL_ERROR'))).toBe(SAVE_FAILED);
    expect(SAVE_FAILED).toBe("We couldn't save this change. Nothing was changed. Try again.");
  });
});

describe('lists, pages and dates', () => {
  it('pages of 50 with the range', () => {
    const rows = Array.from({ length: 68 }, (_, i) => i);
    expect(pageOf(rows, 1)).toMatchObject({
      range: '1 to 50 of 68',
      hasPrev: false,
      hasNext: true,
    });
    expect(pageOf(rows, 2)).toMatchObject({
      range: '51 to 68 of 68',
      hasPrev: true,
      hasNext: false,
    });
    expect(pageOf(rows, 9).page).toBe(2);
    expect(pageOf([], 1).range).toBeNull();
  });

  it('search folds case and accents; hrefs keep only set values', () => {
    expect(matches(['Sushant Lok'], 'sushant')).toBe(true);
    expect(matches(['Café'], 'cafe')).toBe(true);
    expect(matches(['DLF Phase 1'], 'golf')).toBe(false);
    expect(hrefWith('/areas', { status: undefined, q: 'sec', page: 2 })).toBe(
      '/areas?q=sec&page=2',
    );
  });

  it('dates and waits as the console writes them (India time)', () => {
    expect(shortDate('2026-09-28T06:00:00.000Z')).toBe('28 Sep 2026');
    expect(longDate('2026-10-03T06:00:00.000Z')).toBe('Sat 3 Oct 2026');
    expect(timeOfDay('2026-10-05T09:35:00.000Z')).toBe('3:05 pm');
    const now = Date.parse('2026-10-05T12:00:00.000Z');
    expect(waitText('2026-10-05T06:00:00.000Z', now)).toBe('6 h');
    expect(waitText('2026-10-01T12:00:00.000Z', now)).toBe('4 d');
    expect(past24h('2026-10-04T10:00:00.000Z', now)).toBe(true);
    expect(past24h('2026-10-05T10:00:00.000Z', now)).toBe(false);
  });
});

const cat = (
  name: string,
  status: AdminCategory['status'],
  extra: Partial<AdminCategory> = {},
) => ({
  id: `00000000-0000-4000-8000-${String(name.length).padStart(12, '0')}`,
  slug: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  description: null,
  status,
  requires_registration: null,
  target_count: 10,
  version: 1,
  published_at: null,
  sort_order: 0,
  services_count: 0,
  verified_count: 0,
  updated_at: '2026-10-01T00:00:00.000Z',
  ...extra,
});

describe('ADM-14 list model', () => {
  const rows = [
    cat('Architect', 'active', { requires_registration: 'coa' }),
    cat('Carpenter', 'active'),
    cat('Landscape and Garden', 'draft'),
    cat('Furniture', 'inactive'),
  ];
  it('counts every tab over the whole list, then filters', () => {
    const all = categoryList(rows, { tab: 'all' });
    expect(all.counts).toEqual({ all: 4, active: 2, draft: 1, inactive: 1 });
    expect(all.filtered).toBe(false);
    const active = categoryList(rows, { tab: 'active', q: 'arch' });
    expect(active.page.rows.map((r) => r.name)).toEqual(['Architect']);
    expect(active.filtered).toBe(true);
    expect(categoryList(rows, { tab: 'draft', q: 'zzz' }).page.total).toBe(0);
  });

  it('registration and counts read as drawn', () => {
    expect(registrationLabel('coa')).toBe('Council of Architecture');
    expect(registrationLabel(null)).toBe('None');
    expect(categoriesText(16)).toBe('16 categories');
    expect(categoriesText(1)).toBe('1 category');
  });
});

const loc = (name: string, active = true, pincode: string | null = null, zone = 'Central') =>
  ({
    id: `00000000-0000-4000-8000-${String(name.length + (active ? 0 : 100)).padStart(12, '0')}`,
    city_slug: 'gurugram',
    slug: name.toLowerCase().replace(/\W+/g, '-'),
    name,
    zone,
    pincode,
    sort_order: 0,
    active,
    verified_professionals: 3,
  }) as AdminLocality;

describe('ADM-15 list model', () => {
  const rows = [
    loc('Sector 56A'),
    loc('Sector 9', true, '122001', 'Old Gurugram'),
    loc('Sector 56'),
    loc('Sushant Lok Phase 1', false),
  ];
  it('A to Z with numbers in order; Off tab; search by pincode', () => {
    const all = areaList(rows, { tab: 'all' });
    expect(all.page.rows.map((r) => r.name)).toEqual([
      'Sector 9',
      'Sector 56',
      'Sector 56A',
      'Sushant Lok Phase 1',
    ]);
    expect(all.counts).toEqual({ all: 4, active: 3, off: 1 });
    expect(areaList(rows, { tab: 'off' }).page.rows).toHaveLength(1);
    expect(areaList(rows, { tab: 'all', q: '122001' }).page.rows[0]?.name).toBe('Sector 9');
  });

  it('the toolbar count names the city; zones come from the register', () => {
    expect(localitiesText(26)).toBe('City: Gurugram · 26 localities');
    expect(localitiesText(1)).toBe('City: Gurugram · 1 locality');
    expect(zonesOf(rows)).toEqual(['Central', 'Old Gurugram']);
  });
});
