import type { PlanExport } from '@tatva/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { SheetsAccount, SheetsClient } from '../DrawingSheetsCard';
import { memberSheetsClient, packSheets } from './sheets';

const ID = '00000000-0000-4000-8000-000000000001';
const PLAN = '00000000-0000-4000-8000-000000000002';

function exp(over: Partial<PlanExport> = {}): PlanExport {
  return {
    id: ID,
    plan_id: PLAN,
    version: 3,
    kind: 'sheets',
    status: 'queued',
    stage: 'queued',
    progress_done: 0,
    progress_total: 0,
    page_count: null,
    byte_size: null,
    file_name: 'home-sheets.pdf',
    url: null,
    url_expires_at: null,
    failure_reason: null,
    created_at: '2026-11-16T10:00:00.000Z',
    ...over,
  };
}

function account(client: SheetsClient): SheetsAccount {
  return { planId: PLAN, savedVersion: 3, unsaved: false, client };
}

const PDF = new Uint8Array([37, 80, 68, 70]);
const noWait = () => Promise.resolve(undefined);

describe('packSheets (BF-160 item 7, D-BF-1602)', () => {
  it('asks for the saved version, waits with the stage words, reads the file and deletes it', async () => {
    const steps = [
      exp({ status: 'preparing', stage: 'drawing_sheets', progress_done: 0, progress_total: 2 }),
      exp({ status: 'ready', stage: 'ready', url: 'https://files.example/s.pdf', page_count: 2 }),
    ];
    const create = vi.fn((_id: string, _body: unknown) => Promise.resolve(exp()));
    const remove = vi.fn((_id: string, _exportId: string) => Promise.resolve());
    const client: SheetsClient = {
      create,
      get: () => Promise.resolve(steps.shift()!),
      remove,
    };
    const stages: string[] = [];
    const bytes = await packSheets(account(client), {
      wait: noWait,
      onStage: (s) => stages.push(s),
      download: (url) => {
        expect(url).toBe('https://files.example/s.pdf');
        return Promise.resolve(PDF);
      },
    });
    expect(bytes).toEqual(PDF);
    expect(create).toHaveBeenCalledWith(PLAN, {
      version: 3,
      paper: 'A4',
      schedules: { doors: true, windows: true, furniture: true, materials: true },
    });
    expect(stages).toEqual(['Waiting to start', 'Drawing sheet 1 of 2', 'Ready to download']);
    expect(remove).toHaveBeenCalledWith(PLAN, ID);
  });

  it('gives null when sheets are off, failed, removed, too slow or unreadable', async () => {
    const off: SheetsClient = {
      create: () => Promise.resolve('off' as const),
      get: () => Promise.resolve('gone' as const),
      remove: () => Promise.resolve(undefined),
    };
    expect(await packSheets(account(off), { wait: noWait })).toBeNull();

    const failed: SheetsClient = {
      create: () => Promise.resolve(exp()),
      get: () =>
        Promise.resolve(exp({ status: 'failed', stage: 'failed', failure_reason: 'render' })),
      remove: () => Promise.resolve(undefined),
    };
    expect(await packSheets(account(failed), { wait: noWait })).toBeNull();

    const gone: SheetsClient = { ...failed, get: () => Promise.resolve('gone' as const) };
    expect(await packSheets(account(gone), { wait: noWait })).toBeNull();

    const slow: SheetsClient = { ...failed, get: () => Promise.resolve(exp()) };
    expect(await packSheets(account(slow), { wait: noWait, maxPolls: 3 })).toBeNull();

    const ready: SheetsClient = {
      ...failed,
      create: () =>
        Promise.resolve(exp({ status: 'ready', stage: 'ready', url: 'https://x/y.pdf' })),
    };
    const unreadable = await packSheets(account(ready), {
      wait: noWait,
      download: () => Promise.reject(new Error('CORS')),
    });
    expect(unreadable).toBeNull();

    const broken: SheetsClient = { ...failed, create: () => Promise.reject(new Error('500')) };
    expect(await packSheets(account(broken), { wait: noWait })).toBeNull();
  });
});

describe('memberSheetsClient', () => {
  it('calls the DS-063 routes and reads 404 as off or gone', async () => {
    const calls: { url: string; method: string }[] = [];
    let status = 201;
    const fetcher = ((url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? 'GET' });
      return Promise.resolve(
        new Response(status === 204 ? null : JSON.stringify(status < 300 ? exp() : {}), {
          status,
        }),
      );
    }) as unknown as typeof fetch;
    const c = memberSheetsClient(fetcher);
    expect(
      await c.create(PLAN, {
        paper: 'A4',
        schedules: { doors: true, windows: true, furniture: true, materials: true },
      }),
    ).toMatchObject({ id: ID });
    status = 404;
    expect(
      await c.create(PLAN, {
        paper: 'A4',
        schedules: { doors: true, windows: true, furniture: true, materials: true },
      }),
    ).toBe('off');
    expect(await c.get(PLAN, ID)).toBe('gone');
    status = 204;
    await c.remove(PLAN, ID);
    expect(calls.map((x) => `${x.method} ${x.url}`)).toEqual([
      `POST /api/v1/plans/${PLAN}/exports/sheets`,
      `POST /api/v1/plans/${PLAN}/exports/sheets`,
      `GET /api/v1/plans/${PLAN}/exports/${ID}`,
      `DELETE /api/v1/plans/${PLAN}/exports/${ID}`,
    ]);
  });
});
