// @vitest-environment jsdom
import type { CreateA3Set, DrawingIssue, PlanExport } from '@tatva/contracts';
import { createBlankPlan } from '@tatva/design';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawingSetCard, latestIssueOf, SET_COPY } from './DrawingSetCard';
import {
  SHEETS_DELETE_AFTER_MS,
  SHEETS_POLL_MS,
  SHEETS_RENDER_FAILED,
  SHEETS_SIGNED_OUT,
  type SheetsAccount,
  type SheetsClient,
} from './DrawingSheetsCard';
import { ExportDialog } from './ExportDialog';

/** Scenario 2 W2.10: the full A3 drawing set card, with a fake plans API client. */

const PLAN = '11111111-1111-4111-8111-111111111111';
const EXP = '33333333-3333-4333-8333-333333333333';
const ISSUE = '44444444-4444-4444-8444-444444444444';

function exp(over: Partial<PlanExport> = {}): PlanExport {
  return {
    id: EXP,
    plan_id: PLAN,
    version: 3,
    kind: 'a3_set',
    status: 'queued',
    stage: 'queued',
    progress_done: 0,
    progress_total: 0,
    page_count: null,
    byte_size: null,
    file_name: 'Our house, drawing set v3 rev B A3.pdf',
    url: null,
    url_expires_at: null,
    failure_reason: null,
    issue_id: ISSUE,
    created_at: '2026-12-02T06:00:00.000Z',
    ...over,
  };
}

function issue(over: Partial<DrawingIssue> = {}): DrawingIssue {
  return {
    id: ISSUE,
    plan_id: PLAN,
    version: 3,
    revision: 'B',
    purpose: 'client_approval',
    note: null,
    paper: 'A3',
    lint_summary: { errors: 0, warnings: 0 },
    status_at_issue: 'rule_checked',
    issued_by: 'Asha Rao',
    render_status: 'ready',
    approval: 'pending',
    superseded_by: null,
    created_at: '2026-12-02T05:00:00.000Z',
    ...over,
  } as DrawingIssue;
}

function fakeClient(
  created: PlanExport | 'off' | 'forbidden',
  gets: (PlanExport | 'gone')[] = [],
  issues: DrawingIssue[] = [issue()],
) {
  const calls: { set: CreateA3Set[]; remove: string[] } = { set: [], remove: [] };
  const client: SheetsClient = {
    create: () => Promise.reject(new Error('not used')),
    createSet: (_id, body) => {
      calls.set.push(body);
      return Promise.resolve(created);
    },
    issues: () => Promise.resolve(issues),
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

const account = (client: SheetsClient): SheetsAccount => ({
  planId: PLAN,
  savedVersion: 3,
  unsaved: false,
  client,
});
const status = () => host.querySelector('[role="status"]');
const button = (text: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === text) ?? null;
async function render(a: SheetsAccount | null) {
  await act(async () => {
    root.render(<DrawingSetCard account={a} />);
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

describe('full A3 drawing set card (W2.10)', () => {
  it('signed out or a local plan: says why, with no button', async () => {
    await render(null);
    expect(host.textContent).toContain(SHEETS_SIGNED_OUT);
    expect(host.querySelector('button')).toBeNull();
  });

  it('shows the five kinds of sheet and the revision of the latest issue of the saved version', async () => {
    const { client } = fakeClient(exp());
    await render(account(client));
    const labels = [...host.querySelectorAll('label')].map((l) => l.textContent);
    expect(labels).toEqual(['Floor plans', 'Elevations', 'Sections', 'Ceiling plans', 'Schedules']);
    expect(host.querySelector('[data-testid="set-revision"]')?.textContent).toBe(
      'Revision B, For client approval, prints on every sheet.',
    );
    expect(status()?.getAttribute('aria-live')).toBe('polite');
  });

  it('starts with the issue and the parts, shows the stage words, downloads and removes after delivery', async () => {
    const { client, calls } = fakeClient(exp(), [
      exp({ status: 'preparing', stage: 'drawing_sheets', progress_done: 3, progress_total: 15 }),
      exp({
        status: 'ready',
        stage: 'ready',
        page_count: 15,
        url: 'https://files.example/set.pdf',
      }),
    ]);
    await render(account(client));
    const sections = [...host.querySelectorAll('label')].find((l) => l.textContent === 'Sections')!;
    await click(sections.querySelector('input'));
    await click(button(SET_COPY.start));
    expect(calls.set).toEqual([
      {
        version: 3,
        issue_id: ISSUE,
        include: { plans: true, elevations: true, sections: false, rcp: true, schedules: true },
      },
    ]);
    expect(status()?.textContent).toBe('Waiting to start');
    await tick();
    expect(status()?.textContent).toBe('Drawing sheet 4 of 15');
    expect(host.querySelector('fieldset')?.disabled).toBe(true);
    await tick();
    const link = host.querySelector('a');
    expect(link?.textContent).toBe('Download (15 sheets)');
    expect(link?.getAttribute('download')).toBe('Our house, drawing set v3 rev B A3.pdf');
    await click(link);
    await tick(SHEETS_DELETE_AFTER_MS);
    expect(calls.remove).toEqual([EXP]);
  });

  it('without an issue of the saved version, says the set prints "not issued" and sends no issue', async () => {
    const { client, calls } = fakeClient(exp(), [exp()], [issue({ version: 2 })]);
    await render(account(client));
    expect(host.querySelector('[data-testid="set-revision"]')?.textContent).toBe(
      SET_COPY.noIssue(3),
    );
    await click(button(SET_COPY.start));
    expect(calls.set[0]).not.toHaveProperty('issue_id');
  });

  it('disables the start with the reason when nothing is chosen', async () => {
    const { client } = fakeClient(exp());
    await render(account(client));
    for (const input of host.querySelectorAll('input')) await click(input);
    expect(button(SET_COPY.start)?.disabled).toBe(true);
    expect(host.textContent).toContain(SET_COPY.nothing);
  });

  it('says a viewer cannot make it', async () => {
    const viewer = fakeClient('forbidden');
    await render(account(viewer.client));
    await click(button(SET_COPY.start));
    expect(status()?.textContent).toBe(SET_COPY.forbidden);
  });

  it('offers a retry after a failure', async () => {
    const failing = fakeClient(exp(), [
      exp({ status: 'failed', stage: 'failed', failure_reason: 'render' }),
    ]);
    await render(account(failing.client));
    await click(button(SET_COPY.start));
    await tick();
    expect(status()?.textContent).toBe(SHEETS_RENDER_FAILED);
    expect(button(SET_COPY.again)).not.toBeNull();
  });

  it('picks the newest issue of the version', () => {
    const a = issue({ id: 'a', revision: 'A', created_at: '2026-12-01T00:00:00.000Z' });
    const b = issue({ id: 'b', revision: 'B', created_at: '2026-12-02T00:00:00.000Z' });
    expect(latestIssueOf([a, b], 3)?.revision).toBe('B');
    expect(latestIssueOf([a, b], 4)).toBeNull();
  });

  it('is in the export dialog', () => {
    const html = renderToStaticMarkup(
      <ExportDialog
        open
        onClose={() => {}}
        plan={createBlankPlan('Flat')}
        status="user_edited"
        has3d={false}
      />,
    );
    expect(html).toContain(SET_COPY.title);
  });
});
