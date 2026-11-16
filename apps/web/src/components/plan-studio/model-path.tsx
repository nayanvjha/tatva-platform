'use client';

import type {
  InterpretResult,
  PlanAssistantFallbackReason,
  PlanAssistantTurnResult,
  PlanBrief,
  PlanBriefField,
  PlanBriefReadResult,
  PlanScene,
} from '@tatva/contracts';
import {
  analysePlan,
  applyRequirementPatch,
  briefFromRequirements,
  buildDesignContext,
  buildProposal,
  detectBriefLanguage,
  grammarTurn,
  type PlanCommand,
  planToolCommands,
  readBriefByGrammar,
  requirementsFromBrief,
} from '@tatva/design';
import { createContext, type ReactNode, useContext } from 'react';
import {
  type InterpretFallback,
  type Interpreter,
  LOCAL_INTERPRETERS,
  type PlanInterpreters,
  usePlanInterpreters,
} from '@/lib/plan-interpreter';
import { type AssistantAsk, localAsk } from './AssistantPanel';
import {
  type ConversationContext,
  type Interpret,
  ruleInterpret,
  ruleInterpretNow,
} from './conversation/interpret';

/**
 * BF-110 (D-BF-1100, D-BF-1105; REVIEW): the model path's wiring into the three screens that read
 * words. `PlanInterpretersProvider` holds the interpreters chosen for this page
 * (`usePlanInterpreters`, from `PLAN_STUDIO_MODEL_PATH`, off by default); each screen builds its
 * own function from them:
 *
 * - `interpretFrom` for the conversation (`Interpret`),
 * - `askFrom` for the assistant panel (`AssistantAsk`),
 * - `readBriefFrom` for the describe step (`readBrief`).
 *
 * With a local interpreter (every switch off, the state everywhere) each returns the screen's own
 * existing rule-based function itself, so nothing changes. With a remote one, the API is asked
 * first and the screen's rule-based reader answers on every fallback. A remote `commands` answer
 * is checked again on the current plan by the engine before anything is shown (DS-045 rule).
 */

export const PlanInterpretersContext = createContext<PlanInterpreters>(LOCAL_INTERPRETERS);

export function PlanInterpretersProvider({
  modelPath,
  children,
}: {
  /** `PLAN_STUDIO_MODEL_PATH=on`, read on the server (default off). */
  modelPath: boolean;
  children: ReactNode;
}) {
  const interpreters = usePlanInterpreters(modelPath);
  return (
    <PlanInterpretersContext.Provider value={interpreters}>
      {children}
    </PlanInterpretersContext.Provider>
  );
}

export function usePlanInterpretersContext(): PlanInterpreters {
  return useContext(PlanInterpretersContext);
}

/** The conversation's interpreter: `ruleInterpret` itself when local. */
export function interpretFrom(interpreter: Interpreter): Interpret {
  if (interpreter.kind === 'local') return ruleInterpret;
  return async (text: string, context: ConversationContext) => {
    const edit = context.edit;
    const outcome = await interpreter.interpret({
      text,
      purpose: edit ? 'edit' : 'brief',
      context: buildDesignContext({
        project_id: null,
        requirements: context.requirements,
        locks: edit?.locks ?? [],
        plan: edit?.plan ?? null,
        level_id: edit?.level_id ?? null,
        selection: edit?.selection ?? [],
      }),
      rules: () => ruleInterpretNow(text, context),
    });
    return outcome.result;
  };
}

/** The fixed reader's answer on the describe step (the step's own path when no prop is given). */
export const localReadBrief = (text: string, base: PlanBrief): Promise<PlanBriefReadResult> => {
  const g = readBriefByGrammar(text, base);
  return Promise.resolve({
    reader: 'grammar',
    brief: g.brief,
    from_words: g.fromWords,
    needs: g.needs,
    questions: g.questions,
    language: g.language,
    ...(g.understood ? { understood: g.understood } : {}),
    ...(g.ignored ? { ignored: g.ignored } : {}),
  });
};

const BRIEF_FIELDS: readonly PlanBriefField[] = [
  'home',
  'plot',
  'facing',
  'bedrooms',
  'bathrooms',
  'kitchen',
  'extras',
  'priorities',
  'vastu',
  'budget',
];

/** The assistant and describe step's own fallback reasons for a remote fallback. */
const turnReason = (f: InterpretFallback | undefined): PlanAssistantFallbackReason =>
  f === 'timeout' ? 'model_timeout' : f === 'error' ? 'model_failed' : 'ai_off';

/**
 * A model's `requirements` answer as the describe step's result: the patch applied to the brief
 * as requirements, then back to a brief. Only quoted fields are "from your words".
 */
export function briefResultFromPatch(
  result: Extract<InterpretResult, { kind: 'requirements' }>,
  text: string,
  base: PlanBrief,
): PlanBriefReadResult | null {
  const before = requirementsFromBrief(base, {}, { unquoted: 'assume' });
  const after = applyRequirementPatch(before, result.patch, 'said').requirements;
  const built = briefFromRequirements(after, base);
  if (!built.ok) return null;
  const from_words: Partial<Record<PlanBriefField, string>> = {};
  for (const q of result.patch.quotes) {
    const field = q.field === 'vastu_mode' ? 'vastu' : q.field;
    if ((BRIEF_FIELDS as readonly string[]).includes(field))
      from_words[field as PlanBriefField] = q.quote;
  }
  const needs = (['plot', 'facing', 'home', 'bedrooms', 'budget'] as const).filter(
    (f) => !(f in from_words),
  );
  return {
    reader: 'model',
    brief: built.brief,
    from_words,
    needs,
    questions: [],
    language: detectBriefLanguage(text),
  };
}

/** The describe step's reader: `localReadBrief` itself when local. */
export function readBriefFrom(
  interpreter: Interpreter,
): (text: string, base: PlanBrief) => Promise<PlanBriefReadResult> {
  if (interpreter.kind === 'local') return localReadBrief;
  return async (text, base) => {
    const outcome = await interpreter.interpret({
      text,
      purpose: 'brief',
      context: buildDesignContext({
        project_id: null,
        requirements: requirementsFromBrief(base, {}, { unquoted: 'unknown' }),
        locks: [],
        plan: null,
      }),
      rules: () => ({ kind: 'not_understood', reader: 'rule', suggestions: [] }),
    });
    if (outcome.reader === 'model' && outcome.result.kind === 'requirements') {
      const r = briefResultFromPatch(outcome.result, text, base);
      if (r) return r;
    }
    const local = await localReadBrief(text, base);
    if (outcome.reader === 'model') return local;
    const reason = turnReason(outcome.fallback);
    return { ...local, fallback_reason: reason === 'model_timeout' ? 'model_failed' : reason };
  };
}

/** Copy for a model answer the engine could not turn into a change (no numbers, no claims). */
export const MODEL_TURN_COPY = {
  cannot: 'That change cannot be made on this plan.',
  not_understood: 'That could not be read. Try saying the change another way.',
} as const;

/** A model's `InterpretResult` as the assistant panel's turn, checked by the engine first. */
export function turnFromModel(
  result: InterpretResult,
  text: string,
  plan: PlanScene,
): PlanAssistantTurnResult {
  const say = (reply: string): PlanAssistantTurnResult => ({
    reader: 'model',
    reply: reply.slice(0, 600),
    proposal: null,
  });
  switch (result.kind) {
    case 'commands': {
      const an = analysePlan(plan);
      const commands: PlanCommand[] = [];
      for (const call of result.commands) {
        const r = planToolCommands(call, plan, text, an);
        if (!r.ok) return say(`${MODEL_TURN_COPY.cannot} ${r.detail}`);
        commands.push(...r.commands);
      }
      const built = buildProposal(plan, commands, result.summary);
      if (!built.ok) return say(`${MODEL_TURN_COPY.cannot} ${built.error}`);
      return { reader: 'model', reply: result.summary, proposal: built.proposal };
    }
    case 'question':
      return say(result.question);
    case 'refusal':
      return say(result.message);
    case 'answer':
      return say(result.text);
    case 'requirements':
    case 'not_understood':
      return say(MODEL_TURN_COPY.not_understood);
  }
}

/** The assistant panel's reader: `localAsk` itself when local. */
export function askFrom(interpreter: Interpreter): AssistantAsk {
  if (interpreter.kind === 'local') return localAsk;
  return async (text, plan, selection) => {
    const outcome = await interpreter.interpret({
      text,
      purpose: 'edit',
      context: buildDesignContext({
        project_id: null,
        requirements: null,
        locks: [],
        plan,
        selection,
      }),
      rules: () => ({ kind: 'not_understood', reader: 'rule', suggestions: [] }),
    });
    if (outcome.reader === 'model') return turnFromModel(outcome.result, text, plan);
    return { ...grammarTurn(text, plan, selection), fallback_reason: turnReason(outcome.fallback) };
  };
}
