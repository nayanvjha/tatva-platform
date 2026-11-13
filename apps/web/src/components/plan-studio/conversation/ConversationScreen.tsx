'use client';

import {
  type HomeRequirements,
  PLAN_CONVERSATION_MAX_TURNS,
  type PlanConversationTurn,
} from '@tatva/contracts';
import { ArrowLeft } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PlanMode } from '../prefs';
import studio from '../studio.module.css';
import { type ConfirmOutcome, Conversation, useConversationLayout } from './Conversation';
import { CONV_COPY as C } from './copy';
import styles from './conversation.module.css';
import { type ConversationDraft, writeDraft } from './draft-store';
import { type Interpret, ruleInterpret, startRequirements } from './interpret';

/**
 * BF-020: the conversation screen before a plan exists: the empty plan area ("Your plan will
 * appear here") with the conversation beside it (panel), over it (drawer) or below it (sheet).
 * The draft (turns and requirements) is kept on this device through `draft-store.ts` after every
 * change; when storage is blocked or full, it lasts for this visit and says so once.
 */
export function ConversationScreen({
  draft: initialDraft,
  initialText,
  mode,
  onBack,
  onConfirm,
  interpret = ruleInterpret,
}: {
  draft: ConversationDraft;
  initialText: string | null;
  mode: PlanMode;
  onBack: () => void;
  onConfirm: (draft: ConversationDraft) => Promise<ConfirmOutcome>;
  interpret?: Interpret;
}) {
  const layout = useConversationLayout();
  const [draft, setDraft] = useState<ConversationDraft>(initialDraft);
  // Turns and requirements can change in the same tick, so each change builds on the latest.
  const latest = useRef(initialDraft);
  const [notSaved, setNotSaved] = useState(false);
  const save = (change: Partial<ConversationDraft>) => {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setDraft(next);
    if (!writeDraft(next)) setNotSaved(true);
  };
  const requirements: HomeRequirements = draft.requirements ?? startRequirements();

  return (
    <>
      <header className={studio.topbar}>
        <button type="button" className={studio.btnGhost} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {C['common.back']}
        </button>
        <span className={studio.brand}>{C['brand.name']}</span>
      </header>
      <div className={`${styles.screen} ${layout === 'panel' ? styles.screenPanel : ''}`}>
        <main className={styles.planArea}>
          <div>
            {notSaved ? (
              <p className={styles.notSaved} role="status">
                {C['conv.not_saved']}
              </p>
            ) : null}
            <p className={styles.planEmpty}>{C['conv.plan_empty']}</p>
          </div>
        </main>
        <Conversation
          turns={draft.conversation.turns}
          onTurns={(turns: PlanConversationTurn[]) =>
            save({ conversation: { turns: turns.slice(-PLAN_CONVERSATION_MAX_TURNS) } })
          }
          interpret={interpret}
          context={{ requirements }}
          layout={layout}
          mode={mode}
          initialText={initialText}
          onRequirements={(next) => save({ requirements: next })}
          onConfirm={() => onConfirm(latest.current)}
        />
      </div>
    </>
  );
}
