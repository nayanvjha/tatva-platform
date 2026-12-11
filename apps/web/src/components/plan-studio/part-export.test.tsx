// @vitest-environment jsdom
import { PART_EXPORT_LABELS, type CreatePartExport, type PlanExport } from '@tatva/contracts';
import { createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SHEETS_DELETE_AFTER_MS,
  SHEETS_POLL_MS,
  type SheetsAccount,
  type SheetsClient,
} from './DrawingSheetsCard';
import { ExportDialog } from './ExportDialog';
import { PART_EXPORT_COPY, PartExportCard, type PartExportRefusal } from './PartExportCard';

/** AHS-P03.5: the piece export card in its states, with a fake plans API client. */
const PLAN = '11111111-1111-4111-8111-111111111111';
const EXP = '33333333-3333-4333-8333-333333333333';
const PIECE = { id: 'desk_1', name: 'Study desk' };

function exp(over: Partial<PlanExport> = {}): PlanExport {
  return {
    id: EXP,
    plan_id: PLAN,
    version: 3,
    kind: 'part_glb',
    status: 'queued',
    stage: 'queued',
    progress_done: 0,
    progress_total: 0,
    page_count: null,
    byte_size: null,
    file_name: `piece-desk_1-v3 ${PART_EXPORT_LABELS.part_glb}.glb`,
    url: null,
    url_expires_at: null,
    failure_reason: null,
    object_id: 'desk_1',
    label: PART_EXPORT_LABELS.part_glb,
    created_at: '2026-12-12T06:00:00.000Z',
    ...over,
  };
}

function fakeClient(created: PlanExport | PartExportRefusal, gets: (PlanExport | 'gone')[] = []) {
  const calls: { create: CreatePartExport[]; remove: string[] } = { create: [], remove: [] };
  const client: SheetsClient = {
    create: () => Promise.reject(new Error('not used')),
    createPart: (_id, body) => {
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
    root.render(<PartExportCard account={account} piece={PIECE} />);
    await Promise.resolve();
  });
}
async function click(el: Element | null) {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
    await Promise.resolve();
  });
}
const account = (client: SheetsClient): SheetsAccount => ({
  planId: PLAN,
  savedVersion: 3,
  unsaved: false,
  client,
});

describe('piece export card (AHS-P03.5)', () => {
  it('shows each kind with its label next to the option, not only in the file', async () => {
    const { client } = fakeClient(exp());
    await render(account(client));
    expect(host.querySelector('[data-testid="part-export-label-part_glb"]')?.textContent).toBe(
      ' (Geometry preview, not manufacturing-ready)',
    );
    expect(host.querySelector('[data-testid="part-export-label-step_draft"]')?.textContent).toBe(
      ' (Draft solid, not engineering-approved)',
    );
  });

  it('asks for the chosen kind of the saved version and piece, polls, downloads, removes', async () => {
    const url = 'https://files.example.test/signed';
    const ready = exp({
      kind: 'step_draft',
      status: 'ready',
      stage: 'ready',
      url,
      label: PART_EXPORT_LABELS.step_draft,
      file_name: `piece-desk_1-v3 ${PART_EXPORT_LABELS.step_draft}.step`,
    });
    const { client, calls } = fakeClient(exp({ kind: 'step_draft' }), [
      exp({ kind: 'step_draft', status: 'preparing', stage: 'reading_plan' }),
      ready,
    ]);
    await render(account(client));
    await click(host.querySelector('input[value="step_draft"]'));
    await click(button(PART_EXPORT_COPY.options.step_draft.start));
    expect(calls.create).toEqual([{ kind: 'step_draft', version: 3, object_id: 'desk_1' }]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHEETS_POLL_MS);
    });
    expect(status()).toBe('Reading the plan');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHEETS_POLL_MS);
    });
    const link = host.querySelector('a')!;
    expect(link.getAttribute('href')).toBe(url);
    expect(link.getAttribute('download')).toBe(ready.file_name);
    expect(link.textContent).toBe('Download (Draft solid, not engineering-approved)');
    link.addEventListener('click', (e) => e.preventDefault());
    await click(link);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHEETS_DELETE_AFTER_MS);
    });
    expect(calls.remove).toEqual([EXP]);
  });

  it('says each refusal in plain words', async () => {
    for (const [refusal, text] of [
      ['not_ready', PART_EXPORT_COPY.notReady],
      ['failed', PART_EXPORT_COPY.failed],
      ['no_step', PART_EXPORT_COPY.noStep],
      ['forbidden', PART_EXPORT_COPY.forbidden],
      ['busy', PART_EXPORT_COPY.busy],
      ['off', PART_EXPORT_COPY.off],
    ] as const) {
      const { client } = fakeClient(refusal);
      await render(account(client));
      await click(button(PART_EXPORT_COPY.options.part_glb.start));
      expect(status(), refusal).toBe(text);
    }
  });

  it('signed out: says why, with no button', async () => {
    await render(null);
    expect(host.textContent).toContain(PART_EXPORT_COPY.signedOut);
    expect(host.querySelector('button')).toBeNull();
  });

  it('is in the Export dialog only for a piece the editor passes (part_model on, with a spec)', () => {
    const props = {
      open: true,
      onClose: () => {},
      plan: createBlankPlan('Flat'),
      status: 'user_edited' as const,
      has3d: false,
    };
    expect(renderToStaticMarkup(<ExportDialog {...props} />)).not.toContain(PART_EXPORT_COPY.title);
    const html = renderToStaticMarkup(<ExportDialog {...props} piece={PIECE} />);
    expect(html).toContain(PART_EXPORT_COPY.title);
    expect(html).toContain(PART_EXPORT_COPY.signedOut);
  });
});
