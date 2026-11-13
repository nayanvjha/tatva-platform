import { describe, expect, it } from 'vitest';
import {
  initialTurnState,
  TURN_EVENT_TYPES,
  TURN_STATUSES,
  type TurnEvent,
  type TurnEventType,
  turnReducer,
  type TurnState,
  type TurnStatus,
} from './turn-machine';

/** BF-020 (D-BF-0206): one test per row of the requirement 3 table, plus the guards. */

const at = (status: TurnStatus, errorFrom: TurnState['errorFrom'] = null): TurnState => ({
  status,
  errorFrom,
  seq: 5,
});
const noPlan = { hasPlan: false };
const withPlan = { hasPlan: true };
const run = (s: TurnState, e: TurnEvent, ctx = noPlan) => turnReducer(s, e, ctx);

describe('turn machine table (requirement 3)', () => {
  it('idle + send -> reading (first sentence)', () => {
    expect(run(at('idle'), { type: 'send' }).status).toBe('reading');
  });
  it('ready + send -> reading (a new sentence after the first result)', () => {
    expect(run(at('ready'), { type: 'send' }, withPlan).status).toBe('reading');
  });
  it('ready + ask -> asking', () => {
    expect(run(at('ready'), { type: 'ask' }, withPlan).status).toBe('asking');
  });
  it('reading + result(question) -> asking', () => {
    expect(run(at('reading'), { type: 'result', kind: 'question' }).status).toBe('asking');
  });
  it('reading + result(requirements) -> confirming', () => {
    expect(run(at('reading'), { type: 'result', kind: 'requirements' }).status).toBe('confirming');
  });
  it('reading + result(commands) -> editing', () => {
    expect(run(at('reading'), { type: 'result', kind: 'commands' }).status).toBe('editing');
  });
  it('reading + result(answer, refusal or not_understood) -> rest', () => {
    for (const kind of ['answer', 'refusal', 'not_understood'] as const) {
      expect(run(at('reading'), { type: 'result', kind }).status).toBe('idle');
      expect(run(at('reading'), { type: 'result', kind }, withPlan).status).toBe('ready');
    }
  });
  it('reading + fail -> error (from reading)', () => {
    expect(run(at('reading'), { type: 'fail' })).toEqual({
      status: 'error',
      errorFrom: 'reading',
      seq: 5,
    });
  });
  it('reading + cancel -> rest', () => {
    expect(run(at('reading'), { type: 'cancel' }).status).toBe('idle');
    expect(run(at('reading'), { type: 'cancel' }, withPlan).status).toBe('ready');
  });
  it('asking + send -> reading', () => {
    expect(run(at('asking'), { type: 'send' }).status).toBe('reading');
  });
  it('asking + cancel -> rest', () => {
    expect(run(at('asking'), { type: 'cancel' }).status).toBe('idle');
    expect(run(at('asking'), { type: 'cancel' }, withPlan).status).toBe('ready');
  });
  it('confirming + send -> reading', () => {
    expect(run(at('confirming'), { type: 'send' }).status).toBe('reading');
  });
  it('confirming + ask -> asking', () => {
    expect(run(at('confirming'), { type: 'ask' }).status).toBe('asking');
  });
  it('confirming + confirm -> generating', () => {
    expect(run(at('confirming'), { type: 'confirm' }).status).toBe('generating');
  });
  it('confirming + cancel -> rest', () => {
    expect(run(at('confirming'), { type: 'cancel' }).status).toBe('idle');
    expect(run(at('confirming'), { type: 'cancel' }, withPlan).status).toBe('ready');
  });
  it('generating + generated -> ready', () => {
    expect(run(at('generating'), { type: 'generated' }).status).toBe('ready');
  });
  it('generating + fail -> error (from generating)', () => {
    expect(run(at('generating'), { type: 'fail' })).toEqual({
      status: 'error',
      errorFrom: 'generating',
      seq: 5,
    });
  });
  it('generating + cancel -> rest', () => {
    expect(run(at('generating'), { type: 'cancel' }).status).toBe('idle');
    expect(run(at('generating'), { type: 'cancel' }, withPlan).status).toBe('ready');
  });
  it('editing + applied -> ready', () => {
    expect(run(at('editing'), { type: 'applied' }, withPlan).status).toBe('ready');
  });
  it('editing + cancel -> rest', () => {
    expect(run(at('editing'), { type: 'cancel' }, withPlan).status).toBe('ready');
    expect(run(at('editing'), { type: 'cancel' }).status).toBe('idle');
  });
  it('editing + fail -> error (from reading)', () => {
    expect(run(at('editing'), { type: 'fail' }, withPlan)).toEqual({
      status: 'error',
      errorFrom: 'reading',
      seq: 5,
    });
  });
  it('error + retry -> the remembered state', () => {
    expect(run(at('error', 'reading'), { type: 'retry' }).status).toBe('reading');
    expect(run(at('error', 'generating'), { type: 'retry' }).status).toBe('generating');
  });
  it('error + cancel -> rest', () => {
    expect(run(at('error', 'reading'), { type: 'cancel' }).status).toBe('idle');
    expect(run(at('error', 'generating'), { type: 'cancel' }, withPlan).status).toBe('ready');
  });
  it('any + reset -> idle', () => {
    for (const status of TURN_STATUSES) {
      expect(run(at(status), { type: 'reset' }, withPlan).status).toBe('idle');
    }
  });
});

describe('turn machine guards', () => {
  const undefinedEvent: Record<TurnStatus, TurnEvent> = {
    idle: { type: 'confirm' },
    ready: { type: 'generated' },
    reading: { type: 'confirm' },
    asking: { type: 'applied' },
    confirming: { type: 'generated' },
    generating: { type: 'send' },
    editing: { type: 'send' },
    error: { type: 'send' },
  };
  for (const status of TURN_STATUSES) {
    it(`${status}: an undefined event (${undefinedEvent[status].type}) changes nothing`, () => {
      const s = at(status, status === 'error' ? 'reading' : null);
      expect(run(s, undefinedEvent[status])).toBe(s);
    });
  }

  it('no state is a dead end: every state has an event that leaves it', () => {
    const sample: Record<TurnEventType, TurnEvent> = {
      send: { type: 'send' },
      result: { type: 'result', kind: 'not_understood' },
      fail: { type: 'fail' },
      retry: { type: 'retry' },
      cancel: { type: 'cancel' },
      confirm: { type: 'confirm' },
      generated: { type: 'generated' },
      applied: { type: 'applied' },
      ask: { type: 'ask' },
      reset: { type: 'reset' },
    };
    for (const status of TURN_STATUSES) {
      const s = at(status, status === 'error' ? 'reading' : null);
      const leaves = TURN_EVENT_TYPES.filter(
        (t) => t !== 'reset' && run(s, sample[t], { hasPlan: true }).status !== status,
      );
      // idle leaves on send; every other state has a way out other than reset.
      expect(leaves.length, status).toBeGreaterThan(0);
    }
  });

  it('a late result after cancel is ignored', () => {
    let s = initialTurnState();
    s = run(s, { type: 'send' });
    const lateSeq = s.seq;
    s = run(s, { type: 'cancel' });
    expect(s.status).toBe('idle');
    expect(run(s, { type: 'result', kind: 'requirements', seq: lateSeq })).toBe(s);
    // Even after a new sentence, the old read's answer is not taken.
    s = run(s, { type: 'send' });
    expect(run(s, { type: 'result', kind: 'requirements', seq: lateSeq })).toBe(s);
    expect(run(s, { type: 'fail', seq: lateSeq })).toBe(s);
    expect(run(s, { type: 'result', kind: 'requirements', seq: s.seq }).status).toBe('confirming');
  });

  it('a late generation after cancel is ignored', () => {
    let s = run(at('confirming'), { type: 'confirm' });
    const lateSeq = s.seq;
    s = run(s, { type: 'cancel' });
    expect(s.status).toBe('idle');
    s = run(s, { type: 'send' });
    expect(run(s, { type: 'generated', seq: lateSeq })).toBe(s);
  });
});
