import type { InterpretResult } from '@tatva/contracts';

/**
 * BF-020 (D-BF-0206, REVIEW): the conversation's turn state machine, a pure reducer. The table is
 * in the BF-020 prompt, requirement 3, and every row has a unit test named after it. "Rest" is
 * `ready` when a plan or options exist (`ctx.hasPlan`) and `idle` otherwise. Any other pair of
 * state and event leaves the state unchanged, and no state is a dead end.
 *
 * `seq` counts the requests that can come back late (a read or a generation). Every move into
 * `reading` or `generating` and every `cancel` or `reset` takes a new number, so a `result`,
 * `fail` or `generated` that carries an older `seq` is ignored.
 */
export type TurnStatus =
  'idle' | 'reading' | 'asking' | 'confirming' | 'generating' | 'ready' | 'editing' | 'error';

export const TURN_STATUSES: readonly TurnStatus[] = [
  'idle',
  'reading',
  'asking',
  'confirming',
  'generating',
  'ready',
  'editing',
  'error',
];

export interface TurnState {
  status: TurnStatus;
  /** Where `error` came from, so `retry` returns there; null outside `error`. */
  errorFrom: 'reading' | 'generating' | null;
  seq: number;
}

export type TurnEvent =
  | { type: 'send' }
  | { type: 'result'; kind: InterpretResult['kind']; seq?: number }
  | { type: 'fail'; seq?: number }
  | { type: 'retry' }
  | { type: 'cancel' }
  | { type: 'confirm' }
  | { type: 'generated'; seq?: number }
  | { type: 'applied' }
  | { type: 'ask' }
  | { type: 'reset' };

export type TurnEventType = TurnEvent['type'];

export const TURN_EVENT_TYPES: readonly TurnEventType[] = [
  'send',
  'result',
  'fail',
  'retry',
  'cancel',
  'confirm',
  'generated',
  'applied',
  'ask',
  'reset',
];

export interface TurnContext {
  /** True when a plan or options exist. */
  hasPlan: boolean;
}

export const initialTurnState = (): TurnState => ({ status: 'idle', errorFrom: null, seq: 0 });

const rest = (ctx: TurnContext): TurnStatus => (ctx.hasPlan ? 'ready' : 'idle');

const to = (s: TurnState, status: TurnStatus, bump = false): TurnState => ({
  status,
  errorFrom: null,
  seq: bump ? s.seq + 1 : s.seq,
});

/** A late answer to an earlier request: it carries a `seq` that is no longer current. */
const stale = (s: TurnState, e: { seq?: number }) => e.seq !== undefined && e.seq !== s.seq;

export function turnReducer(s: TurnState, e: TurnEvent, ctx: TurnContext): TurnState {
  if (e.type === 'reset') return to(s, 'idle', true);
  switch (s.status) {
    case 'idle':
      if (e.type === 'send') return to(s, 'reading', true);
      return s;
    case 'ready':
      if (e.type === 'send') return to(s, 'reading', true);
      if (e.type === 'ask') return to(s, 'asking');
      return s;
    case 'reading':
      if (e.type === 'result') {
        if (stale(s, e)) return s;
        if (e.kind === 'question') return to(s, 'asking');
        if (e.kind === 'requirements') return to(s, 'confirming');
        if (e.kind === 'commands') return to(s, 'editing');
        return to(s, rest(ctx));
      }
      if (e.type === 'fail') {
        if (stale(s, e)) return s;
        return { status: 'error', errorFrom: 'reading', seq: s.seq };
      }
      if (e.type === 'cancel') return to(s, rest(ctx), true);
      return s;
    case 'asking':
      if (e.type === 'send') return to(s, 'reading', true);
      if (e.type === 'cancel') return to(s, rest(ctx));
      return s;
    case 'confirming':
      if (e.type === 'send') return to(s, 'reading', true);
      if (e.type === 'ask') return to(s, 'asking');
      if (e.type === 'confirm') return to(s, 'generating', true);
      if (e.type === 'cancel') return to(s, rest(ctx));
      return s;
    case 'generating':
      if (e.type === 'generated') {
        if (stale(s, e)) return s;
        return to(s, 'ready');
      }
      if (e.type === 'fail') {
        if (stale(s, e)) return s;
        return { status: 'error', errorFrom: 'generating', seq: s.seq };
      }
      if (e.type === 'cancel') return to(s, rest(ctx), true);
      return s;
    case 'editing':
      if (e.type === 'applied') return to(s, 'ready');
      if (e.type === 'cancel') return to(s, rest(ctx), true);
      if (e.type === 'fail') return { status: 'error', errorFrom: 'reading', seq: s.seq };
      return s;
    case 'error':
      if (e.type === 'retry') return to(s, s.errorFrom ?? 'reading', true);
      if (e.type === 'cancel') return to(s, rest(ctx), true);
      return s;
  }
}
