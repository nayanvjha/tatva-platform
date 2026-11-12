// @vitest-environment jsdom
import type { CreatePlanSheets, PlanExport } from '@tatva/contracts';
import { createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DrawingSheetsCard,
  SHEETS_DELETE_AFTER_MS,
  SHEETS_OFF,
  SHEETS_PLAN_GONE,
  SHEETS_POLL_MS,
  SHEETS_REMOVED,
  SHEETS_RENDER_FAILED,
  SHEETS_SIGNED_OUT,
  sheetsStageText,
  type SheetsAccount,
  type SheetsClient,
} from './DrawingSheetsCard';
import { ExportDialog } from './ExportDialog';

/** DS-063: the drawing sheets card in every state, with a fake plans API client. */

const PLAN = '11111111-1111-4111-8111-111111111111';
const EXP = '22222222-2222-4222-8222-222222222222';

function exp(over: Partial<PlanExport> = {}): PlanExport {
  return {
    id: EXP,
    plan_id: PLAN,
    version: 3,
    kind: 'sheets',
    status: 'queued',
    stage: 'queued',
    progress_done: 0,
    progress_total: 0,
    page_count: null,
    byte_size: null,
    file_name: 'Our house, drawing sheets v3 A3.pdf',
    url: null,
    url_expires_at: null,
    failure_reason: null,
    created_at: '2026-11-12T06:00:00.000Z',
    ...over,
  };
}

/** A client whose GET answers come from a queue (the last one repeats). */
function fakeClient(created: PlanExport | 'off', gets: (PlanExport | 'gone')[] = []) {
  const calls: { create: CreatePlanSheets[]; remove: string[] } = { create: [], remove: [] };
  const client: SheetsClient = {
    create: (_id, body) => {
      calls.create.push(body);
      return Promise.resolve(created);
    },
    get: () => Promise.resolve(gets.length > 1 ? gets.shift()! : gets[0]!),
    remove: (_id, exportId) => {
      calls.remove.push(exportId);
      return Promise.resolve();
    },
  };
  return { client, calls };
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const status = () => host.querySelector('[role="status"]')?.textContent ?? '';
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text) ?? null;
async function render(account: SheetsAccount | null) {
  await act(async () => {
    root.render(<DrawingSheetsCard account={account} />);
    await Promise.resolve();
  });
}
async function tick(ms = SHEETS_POLL_MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
    await Promise.resolve();
  });
}

describe('drawing sheets card (DS-063)', () => {
  it('signed out: says why, with no button', async () => {
    await render(null);
    expect(host.textContent).toContain(SHEETS_SIGNED_OUT);
    expect(host.querySelector('button')).toBeNull();
  });

  it('switch off: says the sheets are not switched on yet', async () => {
    const { client } = fakeClient('off');
    await render({ planId: PLAN, savedVersion: 3, unsaved: false, client });
    await click(button('Make drawing sheets'));
    expect(host.textContent).toContain(SHEETS_OFF);
  });

  it('unsaved changes: names the saved version the sheets will use', async () => {
    const { client, calls } = fakeClient(exp());
    await render({ planId: PLAN, savedVersion: 3, unsaved: true, client });
    expect(host.textContent).toContain('Sheets use your last saved version (version 3).');
    // A3 and one schedule off, chosen by radio and checkbox with labels.
    const a3 = host.querySelector<HTMLInputElement>('input[type="radio"][value="A3"]')!;
    await click(a3);
    const furniture = [...host.querySelectorAll('label')]
      .find((l) => l.textContent === 'Furniture')!
      .querySelector('input')!;
    await click(furniture);
    await click(button('Make drawing sheets'));
    expect(calls.create).toEqual([
      {
        version: 3,
        paper: 'A3',
        schedules: { doors: true, windows: true, furniture: false, materials: true },
      },
    ]);
  });

  it('running: shows the real stages in words, then a download that removes the file after delivery', async () => {
    const url = 'https://files.example.test/signed';
    const { client, calls } = fakeClient(exp(), [
      exp({ status: 'preparing', stage: 'reading_plan' }),
      exp({ status: 'preparing', stage: 'drawing_sheets', progress_done: 1, progress_total: 4 }),
      exp({ status: 'preparing', stage: 'writing_file', progress_done: 4, progress_total: 4 }),
      exp({ status: 'ready', stage: 'ready', page_count: 4, byte_size: 9000, url }),
    ]);
    await render({ planId: PLAN, savedVersion: 3, unsaved: false, client });
    await click(button('Make drawing sheets'));
    const seen = [status()];
    for (let i = 0; i < 4; i++) {
      await tick();
      seen.push(status());
    }
    expect(seen).toEqual([
      'Waiting to start',
      'Reading the plan',
      'Drawing sheet 2 of 4',
      'Saving the file',
      'Ready to download',
    ]);
    expect(host.textContent).not.toMatch(/%/);
    const link = host.querySelector<HTMLAnchorElement>('a[download]')!;
    expect(link.getAttribute('href')).toBe(url);
    expect(link.getAttribute('download')).toBe('Our house, drawing sheets v3 A3.pdf');
    expect(link.textContent).toBe('Download (4 sheets)');
    link.addEventListener('click', (e) => e.preventDefault());
    await click(link);
    expect(calls.remove).toEqual([]);
    await tick(SHEETS_DELETE_AFTER_MS);
    expect(calls.remove).toEqual([EXP]);
    expect(document.activeElement).toBe(host.querySelector('[data-testid="sheets-card"]'));
  });

  it('failed: says why, for a render fault and for a deleted version, and offers to try again', async () => {
    for (const [reason, text] of [
      ['render', SHEETS_RENDER_FAILED],
      ['plan_gone', SHEETS_PLAN_GONE],
    ] as const) {
      const { client } = fakeClient(exp(), [
        exp({ status: 'failed', stage: 'failed', failure_reason: reason }),
      ]);
      await render({ planId: PLAN, savedVersion: 3, unsaved: false, client });
      await click(button('Make drawing sheets'));
      await tick();
      expect(status()).toBe(text);
      expect(button('Make them again')).not.toBeNull();
      act(() => root.unmount());
      root = createRoot(host);
    }
  });

  it('swept: an export removed after delivery says so; Stop cancels a running one', async () => {
    const { client, calls } = fakeClient(exp(), ['gone']);
    await render({ planId: PLAN, savedVersion: 3, unsaved: false, client });
    await click(button('Make drawing sheets'));
    await click(button('Stop'));
    expect(calls.remove).toEqual([EXP]);
    expect(button('Make drawing sheets')).not.toBeNull();
    await click(button('Make drawing sheets'));
    await tick();
    expect(status()).toBe(SHEETS_REMOVED);
  });

  it('words every stage without a number when the total is not known yet', () => {
    expect(sheetsStageText(exp({ stage: 'drawing_sheets' }))).toBe('Drawing the sheets');
    expect(
      sheetsStageText(exp({ stage: 'drawing_sheets', progress_done: 4, progress_total: 4 })),
    ).toBe('Drawing sheet 4 of 4');
  });

  it('sits in the Export dialog next to Quick print, which keeps the browser print', () => {
    const html = renderToStaticMarkup(
      <ExportDialog
        open
        onClose={() => {}}
        plan={createBlankPlan('Flat')}
        status="user_edited"
        has3d={false}
      />,
    );
    expect(html).toContain('Drawing sheets (PDF, made on Tatva)');
    expect(html).toContain('Quick print (this browser)');
    expect(html).toContain(SHEETS_SIGNED_OUT);
    expect(html).not.toContain('>PDF sheet<');
  });
});
