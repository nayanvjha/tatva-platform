import {
  PROJECT_CHAT_MAX_MODEL_CALLS,
  PROJECT_CHAT_MAX_TOOL_CALLS,
  ProjectChatStep,
  type ChatToolCall,
} from '@tatva/contracts';
import type { ChatToolResult } from './chat-figures';
import type { CallModel, ModelCall } from './workspace-turn';

/**
 * AI3-06: the bounded tool loop of a chat turn (the design assistant's pattern, not native tool use).
 * The model answers a `ProjectChatStep`; when it names tools from the closed list, code runs them
 * and calls the model again with the results. At most four tool calls and five model calls a turn,
 * and no new call once the turn's time is nearly spent. The loop hands `workspaceTurn` a plain
 * `TurnStep` (the step without `tool_calls`), so every later rule of the turn applies unchanged.
 */

/** A step call needs at least this long left, or the loop answers with the step it has. */
export const TOOL_LOOP_MIN_STEP_MS = 8_000;

export interface StepOptions {
  /** 0 for the loop; 1 or 2 for the turn's stricter retry. */
  attempt: number;
  /** No tool budget left: the model must answer now. */
  final: boolean;
}

export interface ToolLoopInput {
  callStep: (results: readonly ChatToolResult[], opts: StepOptions) => Promise<ModelCall>;
  runTool: (call: ChatToolCall, id: string) => Promise<ChatToolResult>;
  /** 0 on a suspected injection: the model answers without tools. */
  maxToolCalls?: number;
  maxModelCalls?: number;
  /** Milliseconds left in the turn (for the deadline). */
  timeLeft?: () => number;
}

export interface ToolLoopState {
  results: ChatToolResult[];
  /** Tool calls the model asked for beyond the budget, or that the deadline cut. */
  limited: boolean;
  modelCalls: number;
}

const strip = (s: ProjectChatStep) => ({
  reply: s.reply,
  intent: s.intent,
  planned_changes: s.planned_changes,
  keep: s.keep,
});

function add(sum: ModelCall | null, res: ModelCall): ModelCall {
  if (!sum) return { ...res };
  return {
    ...res,
    tokens_in: sum.tokens_in + res.tokens_in,
    tokens_out: sum.tokens_out + res.tokens_out,
    cost_paise: sum.cost_paise + res.cost_paise,
  };
}

export function createToolLoop(input: ToolLoopInput): { call: CallModel; state: ToolLoopState } {
  const maxTools = input.maxToolCalls ?? PROJECT_CHAT_MAX_TOOL_CALLS;
  const maxModel = input.maxModelCalls ?? PROJECT_CHAT_MAX_MODEL_CALLS;
  const timeLeft = input.timeLeft ?? (() => Number.POSITIVE_INFINITY);
  const state: ToolLoopState = { results: [], limited: false, modelCalls: 0 };
  let used = 0;

  const call: CallModel = async (attempt) => {
    let sum: ModelCall | null = null;
    let last: ProjectChatStep | null = null;
    for (;;) {
      const final = attempt > 0 || used >= maxTools || state.modelCalls + 1 >= maxModel;
      let res: ModelCall;
      try {
        res = await input.callStep(state.results, { attempt, final });
      } catch (err) {
        // A later step failed: answer with the step this attempt already has, so the calls made
        // so far keep their usage and cost. With none, the turn's provider failure path runs.
        if (!last || !sum) throw err;
        state.limited = true;
        return { ...sum, output: strip(last) };
      }
      state.modelCalls += 1;
      sum = add(sum, res);
      const parsed = ProjectChatStep.safeParse(res.output);
      // Outside the contract: the turn asks again with the stricter words (attempt 1, 2).
      if (!parsed.success) return { ...sum, output: res.output };
      last = parsed.data;
      const asked = parsed.data.tool_calls;
      if (!asked.length) return { ...sum, output: strip(parsed.data) };
      if (final) {
        state.limited = true;
        return { ...sum, output: strip(parsed.data) };
      }
      for (const c of asked) {
        if (used >= maxTools) {
          state.limited = true;
          break;
        }
        used += 1;
        state.results.push(await input.runTool(c, `r${state.results.length + 1}`));
      }
      // Out of time for another step: answer with this step (a citation of a result it has not
      // seen names no number, so the guard removes that sentence).
      if (timeLeft() < TOOL_LOOP_MIN_STEP_MS) {
        state.limited = true;
        return { ...sum, output: strip(parsed.data) };
      }
    }
  };
  return { call, state };
}
