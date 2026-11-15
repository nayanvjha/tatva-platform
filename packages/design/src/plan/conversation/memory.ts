import type { InterpretResult, PlanScene, PlanSide, PlanToolCall } from '@tatva/contracts';

/**
 * BF-072 (D-BF-0721, REVIEW): the conversation's short memory for edits in words (spec `07`
 * section 4). It keeps the last six turns: the words, what they were read as, the rooms they
 * touched and whether the change was applied. "It", "that" and "use" mean the room of the latest
 * applied turn, else of the latest proposed one; with no such turn, or when that room is gone,
 * the reader asks. A question Tatva asked (a size, a room, a place) keeps what it was about, so a
 * tapped chip ("2 ft", "Bedroom 2") finishes that change, on the room the question named even if
 * the selection changed in between. Pure data: the screen keeps it with the conversation, and the
 * design context (BF-070) reads its turns.
 */

export const EDIT_MEMORY_TURNS = 6;

/** What an open question was about, so the next words can answer it. */
export type PendingEdit =
  /** "By how much?": the room, the side and the direction are already known. */
  | {
      ask: 'size';
      room_id: string;
      side: PlanSide | 'both';
      change: 'grow' | 'shrink';
      /** The words of the turn that asked (quotes in the finished call may come from them). */
      said: string;
    }
  /** "Which room?" or "Where should it go?": the call waits for one room reference (`hole`). */
  | {
      ask: 'room' | 'place';
      call: PlanToolCall;
      hole: 'room' | 'near' | 'what' | 'next_to';
      said: string;
    }
  /** BF-091: "Which bed do you mean?": the furniture call waits for one piece (a chip). */
  | {
      ask: 'piece';
      call: PlanToolCall;
      hole: 'piece' | 'next_to';
      said: string;
    };

export interface MemoryTurn {
  /** The person's words (at most 600 characters). */
  text: string;
  kind: InterpretResult['kind'];
  /** Rooms the turn's change touches (ids). */
  room_ids: string[];
  /** True once the change was applied. */
  applied: boolean;
  /** For a question: what it was about. */
  pending?: PendingEdit;
}

export interface EditMemory {
  turns: MemoryTurn[];
}

export const emptyEditMemory = (): EditMemory => ({ turns: [] });

/** Adds a turn; only the last six are kept. */
export function rememberTurn(memory: EditMemory, turn: MemoryTurn): EditMemory {
  const t: MemoryTurn = {
    ...turn,
    text: turn.text.slice(0, 600),
    room_ids: [...new Set(turn.room_ids)].slice(0, 20),
  };
  return { turns: [...memory.turns, t].slice(-EDIT_MEMORY_TURNS) };
}

/**
 * Marks the latest proposed change applied (the person pressed Apply), with the rooms the
 * applied change touched when known.
 */
export function markApplied(memory: EditMemory, roomIds?: readonly string[]): EditMemory {
  const at = memory.turns.findLastIndex((t) => t.kind === 'commands' && !t.applied);
  if (at < 0) return memory;
  return {
    turns: memory.turns.map((t, i) =>
      i === at
        ? { ...t, applied: true, room_ids: roomIds ? [...new Set(roomIds)] : t.room_ids }
        : t,
    ),
  };
}

/** Sets the rooms of the latest turn (the screen learns them when it builds the preview). */
export function setLatestRooms(memory: EditMemory, roomIds: readonly string[]): EditMemory {
  if (!memory.turns.length) return memory;
  const last = memory.turns.length - 1;
  return {
    turns: memory.turns.map((t, i) => (i === last ? { ...t, room_ids: [...new Set(roomIds)] } : t)),
  };
}

export type LastChanged = { ok: true; room_id: string } | { ok: false; reason: 'none' | 'gone' };

/**
 * The room "it" means: the first room of the latest applied turn with rooms, else of the latest
 * proposed one. `gone` when that room is no longer in the plan.
 */
export function lastChangedRoom(memory: EditMemory, plan?: Pick<PlanScene, 'rooms'>): LastChanged {
  const withRooms = memory.turns.filter((t) => t.kind === 'commands' && t.room_ids.length);
  const turn = withRooms.findLast((t) => t.applied) ?? withRooms.at(-1);
  const id = turn?.room_ids[0];
  if (!id) return { ok: false, reason: 'none' };
  if (plan && !plan.rooms.some((r) => r.id === id)) return { ok: false, reason: 'gone' };
  return { ok: true, room_id: id };
}

/** The open question, when the latest turn is one Tatva asked and has not been answered. */
export function pendingEdit(memory: EditMemory): PendingEdit | null {
  const last = memory.turns.at(-1);
  return last?.kind === 'question' && last.pending ? last.pending : null;
}
