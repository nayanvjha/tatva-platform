// @vitest-environment jsdom
import type { PartProposalResult, PlanScene } from '@tatva/contracts';
import { applyPlanCommands, type PartCommand } from '@tatva/design';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { furnishedPlan } from '../fixture';
import { ASSIST_COPY, assistError, safeQuestion, showProposal } from './part-assistant';
import { PartAssistant3D } from './PartAssistant3D';
import { type AssistAccount, type PartAssistant, usePartAssistant } from './usePartAssistant';

/**
 * AHS-P05.9: the 3D editor's Tatva AI panel. Nothing is applied before "Accept change"; accept is
 * one approve call with an Idempotency-Key and one `onApply` (one undo step), then the account
 * moves to the server's version; reject and every error leave the plan alone; a question with a
 * number from Tatva AI is never shown; the words never say "approve" or "sign off".
 */
const PLAN = '44444444-4444-4444-8444-444444444444';
const PID = '55555555-5555-4555-8555-555555555555';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function proposal(doc: PlanScene, width = 1500): Extract<PartProposalResult, { kind: 'proposal' }> {
  const table = doc.furniture.find((f) => f.id === 'table_1')!;
  const after = applyPlanCommands(doc, [
    {
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { ...table.part_spec!.params, overall_width: width },
    },
  ]);
  return {
    kind: 'proposal',
    proposal: {
      proposal_id: PID,
      plan_id: PLAN,
      base_version: 7,
      object_id: 'table_1',
      spec: after.furniture.find((f) => f.id === 'table_1')!.part_spec!,
      spec_hash: 'a'.repeat(64),
      diff: [],
      missing: [],
      expires_at: '2030-01-01T00:00:00.000Z',
    },
    summary: 'Wider table.',
    checks: {
      status: 'incomplete',
      checks_version: 'part-checks@1',
      pieces: [{ object_id: 'table_1', status: 'incomplete', layers: [1, 3] }],
      findings: [],
    },
    repairs: 0,
  };
}

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const apiError = (status: number, code: string) =>
  reply(status, { error: { code, message: 'x', details: {}, request_id: 'r' } });

interface Calls {
  fetcher: ReturnType<typeof vi.fn>;
  onApply: ReturnType<typeof vi.fn>;
  account: AssistAccount & {
    saveNow: ReturnType<typeof vi.fn>;
    adoptVersion: ReturnType<typeof vi.fn>;
  };
  hook: { current: PartAssistant | null };
}

function show(
  answers: Response[],
  over: Partial<ComponentProps<typeof PartAssistant3D>> & {
    unsaved?: boolean;
    applyOk?: boolean;
  } = {},
): Calls {
  const doc = furnishedPlan();
  const queue = [...answers];
  const fetcher = vi.fn((..._args: unknown[]) => Promise.resolve(queue.shift() ?? reply(500)));
  const onApply = vi.fn((_c: PartCommand, _s: string) => over.applyOk ?? true);
  const account = {
    accountPlanId: PLAN,
    unsaved: over.unsaved ?? false,
    saveNow: vi.fn(),
    savedVersion: () => 7,
    adoptVersion: vi.fn(),
  };
  const hook: { current: PartAssistant | null } = { current: null };
  function Host() {
    const a = usePartAssistant({
      doc,
      pieceId: 'table_1',
      pieceLabel: 'Table',
      account,
      onApply,
      fetcher,
    });
    hook.current = a;
    return (
      <PartAssistant3D
        assistant={a}
        available
        viewOnly={false}
        accountPlanId={PLAN}
        piece={{ id: 'table_1', label: 'Table' }}
        pro={false}
        onStartSave={null}
        onBack={() => {}}
        {...over}
      />
    );
  }
  act(() => root.render(<Host />));
  return { fetcher, onApply, account, hook };
}

const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const buttonNamed = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name) ?? null;

async function ask(text: string) {
  const area = host.querySelector('textarea')!;
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, 'value', text, area);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    buttonNamed(ASSIST_COPY.send)!.click();
    await Promise.resolve();
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const click = async (name: string) => {
  await act(async () => {
    buttonNamed(name)!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('Tatva AI panel in the 3D editor (AHS-P05.9)', () => {
  it('proposal: change lines and checks from code, a preview, and nothing applied', async () => {
    const c = show([reply(201, proposal(furnishedPlan()))]);
    await ask('make the table wider, 1500');
    const [url, init] = c.fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/api/v1/plans/${PLAN}/parts/proposals`);
    expect(JSON.parse(init.body as string)).toEqual({
      base_version: 7,
      object_id: 'table_1',
      message: 'make the table wider, 1500',
    });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeTruthy();
    expect(q('assist3d')!.getAttribute('data-state')).toBe('proposal');
    expect(q('assist3d-lines')!.textContent).toBe('Table length 1200 mm to 1500 mm');
    expect(q('assist3d-checks')!.textContent).toBe(ASSIST_COPY.checkIncomplete);
    expect(q('assist3d-preview-note')!.textContent).toBe(ASSIST_COPY.previewNote);
    // The preview is the plan with the change; the plan itself is untouched.
    const preview = c.hook.current!.preview!;
    expect(preview.furniture.find((f) => f.id === 'table_1')!.part_spec!.envelope[0]).toBe(1500);
    expect(c.onApply).not.toHaveBeenCalled();
    expect(c.fetcher).toHaveBeenCalledTimes(1);
    // The model's own summary text is not shown (only code-written lines).
    expect(host.textContent).not.toContain('Wider table.');
    // Simple: no command list.
    expect(q('assist3d-commands')).toBeNull();
  });

  it('accept: one approve with an Idempotency-Key, one undo step, the account moves on', async () => {
    const c = show([
      reply(201, proposal(furnishedPlan())),
      reply(200, { version: 8, validation_record_ids: [], diff: [], piece: null }),
    ]);
    await ask('make the table 1500 wide');
    await click(ASSIST_COPY.accept);
    const [url, init] = c.fetcher.mock.calls[1] as [string, RequestInit];
    expect(url).toBe(`/api/v1/plans/${PLAN}/parts/proposals/${PID}/approve`);
    expect(JSON.parse(init.body as string)).toEqual({ base_version: 7 });
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(`accept-${PID}`);
    expect(c.onApply).toHaveBeenCalledTimes(1);
    expect(c.onApply.mock.calls[0]![0]).toMatchObject({
      type: 'edit_part_params',
      furniture_id: 'table_1',
    });
    expect(c.account.adoptVersion).toHaveBeenCalledWith(8);
    expect(q('assist3d-done')!.textContent).toBe(ASSIST_COPY.acceptedNote);
    expect(c.hook.current!.preview).toBeNull();
  });

  it('accept the engine refuses locally: the server scene is loaded instead', async () => {
    const doc = furnishedPlan();
    const c = show(
      [
        reply(201, proposal(doc)),
        reply(200, { version: 8, validation_record_ids: [], diff: [], piece: null }),
        reply(200, {
          id: PLAN,
          title: 'Home',
          current_version: 8,
          status: 'user_edited',
          errors: 0,
          warnings: 0,
          updated_at: '2026-12-12T00:00:00.000Z',
          project_id: null,
          scene: doc,
          findings: [],
          ladder: [],
        }),
      ],
      { applyOk: false },
    );
    await ask('wider');
    await click(ASSIST_COPY.accept);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(c.fetcher.mock.calls[2]![0]).toBe(`/api/v1/plans/${PLAN}`);
    expect(c.account.adoptVersion).toHaveBeenCalledWith(
      8,
      expect.objectContaining({ name: doc.name }),
    );
  });

  it('reject: the plan is unchanged and the reason is kept on the server', async () => {
    const c = show([reply(201, proposal(furnishedPlan())), reply(204)]);
    await ask('wider');
    await click(ASSIST_COPY.reject);
    expect(c.fetcher.mock.calls[1]![0]).toBe(`/api/v1/plans/${PLAN}/parts/proposals/${PID}/reject`);
    expect(c.onApply).not.toHaveBeenCalled();
    expect(c.account.adoptVersion).not.toHaveBeenCalled();
    expect(q('assist3d-done')!.textContent).toBe(ASSIST_COPY.rejected);
    expect(c.hook.current!.preview).toBeNull();
  });

  it('expired, conflict and checks failed on accept: words, nothing applied', async () => {
    for (const [code, words] of [
      ['PART_PROPOSAL_EXPIRED', ASSIST_COPY.expired],
      ['DESIGN_VERSION_CONFLICT', ASSIST_COPY.conflict],
      ['PART_CHECKS_FAILED', ASSIST_COPY.checksFailed],
    ] as const) {
      const c = show([reply(201, proposal(furnishedPlan())), apiError(409, code)]);
      await ask('wider');
      await click(ASSIST_COPY.accept);
      expect(q('assist3d-error')!.textContent).toBe(words);
      expect(c.onApply).not.toHaveBeenCalled();
      expect(c.account.adoptVersion).not.toHaveBeenCalled();
    }
    expect(ASSIST_COPY.conflict).toBe('Someone changed this. Review again.');
  });

  it('a question: shown when written in words; one with a number is replaced', async () => {
    const c = show([
      reply(201, {
        kind: 'question',
        run_id: PID,
        reason: 'ask_user',
        question: 'Make it 2100 mm high?',
        rule: null,
      }),
    ]);
    await ask('taller');
    expect(q('assist3d-question')!.textContent).toBe(ASSIST_COPY.questionFallback);
    expect(host.textContent).not.toContain('2100');
    expect(c.onApply).not.toHaveBeenCalled();
    expect(safeQuestion('Which side should get wider?')).toBe('Which side should get wider?');
  });

  it('offline: waits for the network and sends nothing', async () => {
    vi.stubGlobal('navigator', { ...navigator, onLine: false });
    const c = show([]);
    await ask('wider');
    expect(q('assist3d-error')!.textContent).toBe(ASSIST_COPY.offline);
    expect(c.fetcher).not.toHaveBeenCalled();
  });

  it('Tatva AI off or unavailable: honest words, no proposal', async () => {
    const c = show([apiError(503, 'AI_DISABLED')]);
    await ask('wider');
    expect(q('assist3d-error')!.textContent).toBe(ASSIST_COPY.unavailable);
    expect(c.onApply).not.toHaveBeenCalled();
    expect(assistError(404, 'NOT_FOUND')).toBe('unavailable');
    expect(assistError(429, 'AI_LIMIT_REACHED')).toBe('limit');
    act(() => root.unmount());
    root = createRoot(host);
    const off = show([], { available: false });
    expect(q('assist3d')!.getAttribute('data-state')).toBe('off');
    expect(host.querySelector('textarea')).toBeNull();
    expect(off.fetcher).not.toHaveBeenCalled();
  });

  it('a change still being saved is saved first; nothing is asked', async () => {
    const c = show([], { unsaved: true });
    await ask('wider');
    expect(c.account.saveNow).toHaveBeenCalledTimes(1);
    expect(c.fetcher).not.toHaveBeenCalled();
    expect(host.textContent).toContain(ASSIST_COPY.needSave);
  });

  it('a viewer and a browser-only plan cannot ask', () => {
    show([], { viewOnly: true });
    expect(q('assist3d')!.getAttribute('data-state')).toBe('view_only');
    act(() => root.unmount());
    root = createRoot(host);
    show([], { accountPlanId: null });
    expect(q('assist3d')!.getAttribute('data-state')).toBe('account');
  });

  it('Professional shows the typed commands', async () => {
    show([reply(201, proposal(furnishedPlan()))], { pro: true });
    await ask('wider');
    expect(q('assist3d-commands')!.textContent).toContain('"edit_part_params"');
  });

  it('a proposal for a piece no longer on the plan is not shown', () => {
    const doc = furnishedPlan();
    const p = proposal(doc);
    const gone = { ...doc, furniture: doc.furniture.filter((f) => f.id !== 'table_1') };
    expect(showProposal(gone, p)).toBeNull();
  });

  it('the words: Tatva AI, never bare AI, approve, sign off or an em dash', () => {
    for (const s of Object.values(ASSIST_COPY)) {
      expect(s.replace(/Tatva AI/g, '')).not.toMatch(/\bAI\b/);
      expect(s.toLowerCase()).not.toMatch(/approve|sign off|sign-off/);
      expect(s).not.toContain('\u2014');
    }
    expect(ASSIST_COPY.accept).toBe('Accept change');
  });
});
