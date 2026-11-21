// @vitest-environment jsdom
import { SUPPLIER_ENQUIRY_CONSENT_VERSION, type AdminCatalogueIngestRow } from '@tatva/contracts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNeverIndexed } from '@/proxy';
import { AskSupplier } from './AskSupplier';
import { ASK_COPY } from './copy';
import { supplierNext } from './paths';
import { readSupplier } from './supplier-client';
import { problemsCsv } from './SupplierImports';
import { areasFrom } from './SupplierViews';

/**
 * EC-017 web (D-EC-1703, D-EC-1707): the supplier area's states, "Ask the supplier" with consent,
 * the rows-with-problems download, the city list and the never-indexed paths. Every name is a TEST
 * FIXTURE.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const fail = (status: number, code: string) =>
  json(status, { error: { code, message: code, details: {}, request_id: 'r' } });

describe('supplier area state (readSupplier)', () => {
  it('maps the answers onto plain states', async () => {
    const me = {
      member_id: '00000000-0000-4000-8000-000000017001',
      role: 'owner',
      organisation: {
        id: '00000000-0000-4000-8000-000000017002',
        slug: 'test-fixture-woodline',
        name: 'TEST FIXTURE Woodline',
        city: 'gurugram',
        status: 'active',
        verified_on: '2026-11-21',
      },
    };
    expect(await readSupplier(() => Promise.resolve(json(200, me)))).toMatchObject({
      kind: 'ready',
    });
    expect(await readSupplier(() => Promise.resolve(fail(401, 'UNAUTHENTICATED')))).toEqual({
      kind: 'signed_out',
    });
    expect(await readSupplier(() => Promise.resolve(fail(403, 'SUPPLIER_NOT_MEMBER')))).toEqual({
      kind: 'not_member',
    });
    expect(await readSupplier(() => Promise.resolve(fail(404, 'NOT_FOUND')))).toEqual({
      kind: 'off',
    });
    expect(await readSupplier(() => Promise.resolve(fail(500, 'INTERNAL')))).toMatchObject({
      kind: 'failed',
    });
  });
});

describe('small rules', () => {
  it('reads a city list and refuses anything that is not a short name', () => {
    expect(areasFrom('Gurugram, delhi, gurugram')).toEqual(['gurugram', 'delhi']);
    expect(areasFrom('New Delhi')).toEqual(['new-delhi']);
    expect(areasFrom('')).toEqual([]);
    expect(areasFrom('delhi; <b>')).toBeNull();
  });

  it('returns after sign-in only inside the supplier area or the products pages', () => {
    expect(supplierNext('/supplier/imports')).toBe('/supplier/imports');
    expect(supplierNext('/products/item/abc')).toBe('/products/item/abc');
    expect(supplierNext('//evil.example')).toBe('/supplier');
    expect(supplierNext('/studio/plan')).toBe('/supplier');
    expect(supplierNext(undefined)).toBe('/supplier');
  });

  it('never indexes the supplier area or the member’s enquiries', () => {
    expect(isNeverIndexed('/supplier')).toBe(true);
    expect(isNeverIndexed('/supplier/enquiries/x')).toBe(true);
    expect(isNeverIndexed('/products/enquiries')).toBe(true);
    expect(isNeverIndexed('/suppliers/test-fixture-woodline')).toBe(false);
  });

  it('lists only rows with problems in the download, quoting commas', () => {
    const rows: AdminCatalogueIngestRow[] = [
      {
        row: 1,
        outcome: 'ok',
        product_id: null,
        matched_product_id: null,
        product_name: 'A',
        messages: [],
      },
      {
        row: 2,
        outcome: 'error',
        product_id: null,
        matched_product_id: null,
        product_name: 'TEST FIXTURE bed, queen',
        messages: [
          { field: 'depth_mm', code: 'SIZE_MISSING', severity: 'error', message: 'Depth missing' },
        ],
      },
    ];
    const csv = problemsCsv(rows).split('\n');
    expect(csv).toHaveLength(2);
    expect(csv[1]).toContain('"TEST FIXTURE bed, queen"');
    expect(csv[1]).toContain('Depth missing');
  });
});

describe('Ask the supplier (EC-P-06)', () => {
  let host: HTMLDivElement;
  let root: Root;
  const calls: { url: string; body: unknown }[] = [];
  let signedIn = true;

  beforeEach(() => {
    calls.length = 0;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        calls.push({
          url,
          body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
        });
        if (url.endsWith('/auth/web/status')) return Promise.resolve(json(200, { enabled: true }));
        if (url.endsWith('/me'))
          return Promise.resolve(signedIn ? json(200, {}) : fail(401, 'UNAUTHENTICATED'));
        return Promise.resolve(
          json(201, {
            enquiry: {
              id: '00000000-0000-4000-8000-000000017010',
              status: 'open',
              product_id: '00000000-0000-4000-8000-000000017011',
              product_name: 'TEST FIXTURE bed',
              other_party: 'TEST FIXTURE Woodline',
              last_message_at: '2026-11-21T10:00:00.000Z',
              unread: false,
              created_at: '2026-11-21T10:00:00.000Z',
            },
            messages: [],
            can_reply: true,
          }),
        );
      }),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  /** One user step, then let the fetches and renders it started settle. */
  const step = (fn: () => void) =>
    act(async () => {
      fn();
      await new Promise((r) => setTimeout(r, 0));
    });
  const render = async () => {
    await step(() =>
      root.render(
        <AskSupplier
          productId="00000000-0000-4000-8000-000000017011"
          supplierName="TEST FIXTURE Woodline"
        />,
      ),
    );
    await step(() => undefined);
  };
  const button = (text: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
  const setValue = (el: HTMLTextAreaElement, value: string) => {
    const proto = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
    proto.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('offers sign-in when signed out', async () => {
    signedIn = false;
    await render();
    expect(host.textContent).toContain(ASK_COPY.signIn);
    signedIn = true;
  });

  it('needs the question and the consent tick, then sends with the consent version', async () => {
    await render();
    await step(() => button(ASK_COPY.button).click());
    expect(host.textContent).toContain('My phone number is not shared');
    await step(() => button(ASK_COPY.send).click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(ASK_COPY.needText);
    await step(() => setValue(host.querySelector('textarea')!, 'TEST FIXTURE in teak?'));
    await step(() => button(ASK_COPY.send).click());
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(ASK_COPY.needConsent);
    expect(calls.some((c) => c.url.includes('/enquiries'))).toBe(false);
    await step(() => (host.querySelector('input[type="checkbox"]') as HTMLInputElement).click());
    await step(() => button(ASK_COPY.send).click());
    const sent = calls.find((c) => c.url.includes('/enquiries'))!;
    expect(sent.body).toMatchObject({
      body: 'TEST FIXTURE in teak?',
      consent: true,
      consent_version: SUPPLIER_ENQUIRY_CONSENT_VERSION,
    });
    expect(host.textContent).toContain(ASK_COPY.sent);
  });
});
