import type { HomeRequirements, InterpretResult, PlanConversationTurn } from '@tatva/contracts';
import { useState } from 'react';
import { type ConfirmOutcome, Conversation, type ConversationLayout } from './Conversation';
import { type Interpret, ruleInterpret, startRequirements } from './interpret';
import type { RequirementFlowDraft } from './requirement-flow';
import type { TurnState } from './turn-machine';

/** BF-020 test fixtures: one Tatva reply of every `InterpretResult` kind, on the rule path. */
export const RESULTS: Record<InterpretResult['kind'], InterpretResult> = {
  requirements: {
    kind: 'requirements',
    reader: 'rule',
    patch: { bedrooms: 3, quotes: [{ field: 'bedrooms', quote: '3BHK' }] },
    quotes: ['3BHK'],
  },
  question: {
    kind: 'question',
    reader: 'rule',
    question: 'How many cars should the parking fit?',
    options: [
      { id: 'one', label: 'One car' },
      { id: 'two', label: 'Two cars' },
    ],
  },
  refusal: {
    kind: 'refusal',
    reader: 'rule',
    reason: 'structural',
    message:
      'Tatva cannot size beams or columns. A structural engineer decides beam sizes for your home.',
  },
  not_understood: {
    kind: 'not_understood',
    reader: 'rule',
    suggestions: ['A 2BHK flat with an open kitchen'],
  },
  commands: {
    kind: 'commands',
    reader: 'rule',
    commands: [{ name: 'set_room_name', arguments: { room_id: 'r1', name: 'Study' } }],
    summary: 'Rename the room to Study',
  } as unknown as InterpretResult,
  answer: {
    kind: 'answer',
    reader: 'rule',
    text: 'The kitchen is next to the dining area.',
    // BF-072: an answer resting on rule ids is labelled "From Tatva's rule table"
    // (conversation-edit.test.tsx); this plain Tatva message carries the reader label.
    sources: [],
  },
};

export const TEXTS: Record<InterpretResult['kind'], string> = {
  requirements: '3 bedrooms',
  question: 'How many cars should the parking fit?',
  refusal: RESULTS.refusal.kind === 'refusal' ? RESULTS.refusal.message : '',
  not_understood: 'I could not understand that yet',
  commands: 'Rename the room to Study',
  answer: 'The kitchen is next to the dining area.',
};

export function turnsFor(kind: InterpretResult['kind']): PlanConversationTurn[] {
  const at = '2026-11-14T10:00:00.000Z';
  return [
    { id: `${kind}-p`, at, from: 'person', text: 'A 3BHK house' },
    { id: `${kind}-t`, at, from: 'tatva', text: TEXTS[kind], result: RESULTS[kind] },
  ];
}

/** A Conversation that keeps its own turns, as the screen does. */
export function Harness({
  interpret = ruleInterpret,
  initial = [],
  layout = 'panel',
  initialState,
  onConfirm,
  confirmGenerates,
  flow,
  requirements,
}: {
  interpret?: Interpret;
  initial?: PlanConversationTurn[];
  layout?: ConversationLayout;
  initialState?: TurnState;
  onConfirm?: () => Promise<ConfirmOutcome>;
  confirmGenerates?: boolean;
  flow?: RequirementFlowDraft;
  /** BF-032: the requirements the conversation starts with (none known by default). */
  requirements?: HomeRequirements;
}) {
  const [turns, setTurns] = useState(initial);
  return (
    <Conversation
      turns={turns}
      onTurns={setTurns}
      interpret={interpret}
      context={{ requirements: requirements ?? startRequirements() }}
      layout={layout}
      mode="simple"
      initialState={initialState}
      onConfirm={onConfirm}
      confirmGenerates={confirmGenerates}
      flow={flow}
    />
  );
}
