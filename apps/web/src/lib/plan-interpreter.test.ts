import type { DesignContext, InterpretResult } from '@tatva/contracts';
import { buildDesignContext } from '@tatva/design';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseInterpreter,
  fallbackOf,
  INTERPRET_URL,
  type InterpretInput,
  type Interpreter,
  localInterpreter,
  MODEL_PATH_COPY,
  MODEL_PATH_OFF,
  MODEL_PATH_TIMEOUT_MS,
  type ModelPathStatus,
  readModelPathStatus,
  remoteInterpreter,
  showsFallbackLine,
} from './plan-interpreter';

/** BF-110 (section 15): the chooser, the 10 s timeout, the fallbacks and the label rule. */

const context: DesignContext = buildDesignContext({
  project_id: null,
  requirements: null,
  locks: [],
  plan: null,
});
const RULE: InterpretResult = { kind: 'not_understood', reader: 'rule', suggestions: ['3 BHK'] };
const MODEL: InterpretResult = {
  kind: 'answer',
  reader: 'model',
  text: 'A suggestion to check.',
  sources: [],
};
const input = (rules: () => InterpretResult = () => ({ ...RULE })): InterpretInput => ({
  text: '3 BHK flat',
  context,
  purpose: 'brief',
  rules,
});
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );
const ON: ModelPathStatus = {
  signedIn: true,
  capabilities: { plan_brief: true, plan_edit: true, plan_explain: true },
};
const fakeRemote: Interpreter = { kind: 'remote', interpret: () => Promise.reject(new Error()) };

describe('chooseInterpreter', () => {
  it('is remote only when the switch, the session and the capability all agree', () => {
    for (const modelPath of [false, true])
      for (const signedIn of [false, true])
        for (const cap of [false, true]) {
          const status: ModelPathStatus = {
            signedIn,
            capabilities: { plan_brief: cap, plan_edit: false, plan_explain: false },
          };
          const chosen = chooseInterpreter({ modelPath }, status, 'brief', fakeRemote);
          expect(chosen === fakeRemote, `${modelPath} ${signedIn} ${cap}`).toBe(
            modelPath && signedIn && cap,
          );
        }
    expect(chooseInterpreter({ modelPath: true }, null, 'brief', fakeRemote)).toBe(
      localInterpreter,
    );
    expect(chooseInterpreter({ modelPath: true }, ON, 'edit', fakeRemote)).toBe(fakeRemote);
    expect(chooseInterpreter({ modelPath: true }, MODEL_PATH_OFF, 'edit', fakeRemote)).toBe(
      localInterpreter,
    );
  });
});

describe('localInterpreter', () => {
  it('answers with the screen rule reader and never with the model reader', async () => {
    const o = await localInterpreter.interpret(input());
    expect(o).toEqual({ result: RULE, reader: 'rule' });
    // Even a rules function that returned `model` cannot produce a model answer locally.
    const forced = await localInterpreter.interpret(input(() => ({ ...MODEL })));
    expect(forced.reader).toBe('rule');
    expect(forced.result.reader).toBe('rule');
  });
});

describe('remoteInterpreter', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('posts the words, purpose and context and returns a model answer', async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
      json({ result: MODEL, reader: 'model' }),
    );
    const o = await remoteInterpreter({ fetch: fetchMock as never }).interpret(input());
    expect(o).toEqual({ result: MODEL, reader: 'model' });
    expect(fetchMock.mock.calls[0]![0]).toBe(INTERPRET_URL);
    const sent = fetchMock.mock.calls[0]![1]!.body;
    const body = JSON.parse(typeof sent === 'string' ? sent : '{}') as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['context', 'purpose', 'text']);
  });

  it('falls back to the rule reader after 10 s', async () => {
    const hang = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const p = remoteInterpreter({ fetch: hang as never }).interpret(input());
    await vi.advanceTimersByTimeAsync(MODEL_PATH_TIMEOUT_MS - 1);
    let settled = false;
    void p.then(() => (settled = true));
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const o = await p;
    expect(o).toMatchObject({ reader: 'rule', fallback: 'timeout', result: RULE });
    expect(MODEL_PATH_TIMEOUT_MS).toBe(10_000);
    expect(fallbackOf(o.result)).toBe('timeout');
    expect(showsFallbackLine(fallbackOf(o.result))).toBe(true);
  });

  it('falls back with error on a network error, a 5xx, a 4xx or a malformed answer', async () => {
    const cases: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError('network')),
      () => json({ error: { code: 'INTERNAL' } }, 500),
      () => json({ error: { code: 'VALIDATION_FAILED' } }, 400),
      () => json({ result: { kind: 'commands', reader: 'model' }, reader: 'model' }),
      // A model reader that does not match its result is refused by zod.
      () => json({ result: RULE, reader: 'model' }),
    ];
    for (const c of cases) {
      const o = await remoteInterpreter({ fetch: c }).interpret(input());
      expect(o).toMatchObject({ reader: 'rule', fallback: 'error', result: RULE });
    }
  });

  it('is signed_out on a 401 and uses the screen reader for a server rule answer', async () => {
    const out = await remoteInterpreter({ fetch: () => json({}, 401) }).interpret(input());
    expect(out).toMatchObject({ reader: 'rule', fallback: 'signed_out' });
    expect(showsFallbackLine(out.fallback)).toBe(false);
    const server: InterpretResult = { kind: 'not_understood', reader: 'rule', suggestions: [] };
    const off = await remoteInterpreter({
      fetch: () => json({ result: server, reader: 'rule', fallback: 'switch_off' }),
    }).interpret(input());
    expect(off).toMatchObject({ reader: 'rule', fallback: 'switch_off', result: RULE });
  });

  it('never calls the rule reader when a model answered, and never labels a fallback as model', async () => {
    const rules = vi.fn(() => ({ ...RULE }));
    await remoteInterpreter({
      fetch: () => json({ result: MODEL, reader: 'model' }),
    }).interpret(input(rules));
    expect(rules).not.toHaveBeenCalled();
    const o = await remoteInterpreter({ fetch: () => json({}, 503) }).interpret(
      input(() => ({ ...MODEL })),
    );
    expect(o.reader).toBe('rule');
    expect(o.result.reader).toBe('rule');
  });
});

describe('readModelPathStatus', () => {
  it('reads signed out on 401 and the capabilities on 200', async () => {
    expect(await readModelPathStatus(() => json({}, 401))).toEqual(MODEL_PATH_OFF);
    expect(await readModelPathStatus(() => json({}, 404))).toEqual(MODEL_PATH_OFF);
    const cap = (enabled: boolean) => ({
      enabled,
      reason: enabled ? 'on' : 'capability_off',
    });
    const s = await readModelPathStatus(() =>
      json({
        capabilities: {
          plan_brief: cap(true),
          plan_edit: cap(false),
          plan_explain: cap(false),
          plan_render: cap(false),
        },
      }),
    );
    expect(s).toEqual({
      signedIn: true,
      capabilities: { plan_brief: true, plan_edit: false, plan_explain: false },
    });
  });

  it('keeps the plain copy free of the word Tatva AI', () => {
    for (const v of Object.values(MODEL_PATH_COPY)) expect(v).not.toMatch(/\bAI\b/);
  });
});
