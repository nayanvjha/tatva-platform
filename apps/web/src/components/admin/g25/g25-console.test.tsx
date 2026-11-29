// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_NAV } from '../nav';
import { AuditSearch } from './AuditSearch';
import { CreditsConsole } from './CreditsConsole';

/** G-25: the console's new pages: nav entries, the audit reason gate, prices and the grant form by role. */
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
  vi.unstubAllGlobals();
});
const prices = [
  {
    capability: 'room_redesign' as const,
    credits: 2,
    provisional: true,
    basis: 'Provisional: estimate',
    updated_at: '2026-11-26T00:00:00.000Z',
  },
];

describe('G-25 console', () => {
  it('lists Tatva AI spend and queues for ops, credits for ops, and the audit log for super admins only', () => {
    const items = ADMIN_NAV.flatMap((g) => g.items);
    expect(items.find((i) => i.href === '/ops/queues')?.roles).toEqual(['ops']);
    expect(items.find((i) => i.href === '/ai/spend')?.roles).toEqual(['ops']);
    expect(items.find((i) => i.href === '/audit')?.roles).toEqual([]);
  });

  it('will not search the audit log without a reason', () => {
    act(() => root.render(<AuditSearch />));
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Search')!;
    expect(button.disabled).toBe(true);
  });

  it('shows prices read-only and no grant form to ops, editable to super admins', () => {
    act(() => root.render(<CreditsConsole prices={prices} superAdmin={false} />));
    expect(host.textContent).toContain('Provisional');
    expect(host.querySelector('input[type="number"]')).toBeNull();
    act(() => root.render(<CreditsConsole prices={prices} superAdmin />));
    expect(host.querySelector('input[aria-label="Credits for room_redesign"]')).not.toBeNull();
    expect(host.textContent).toContain('Payments are not set up yet');
  });
});
