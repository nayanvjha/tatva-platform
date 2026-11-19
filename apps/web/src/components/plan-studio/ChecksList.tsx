'use client';

import {
  CHECK_SECTION_HEADS,
  CHECKS_SCREENING_LINE,
  type ChecksView,
  type FindingCardData,
  type NotCheckedItem,
} from '@tatva/design';
import { type ReactNode, useState } from 'react';
import { CHECKS_COPY } from './ChecksPill';
import { FindingCard } from './FindingCard';
import { RuleSetCard } from './RuleSetCard';
import styles from './studio.module.css';

/**
 * BF-120: "Checks on your design" in homeowner words. The screening line first, then the
 * sections worst first: Important issues, Needs attention, Not checked, Looks good (with the notes
 * folded under "Show n notes"). The title is the dialog's own heading.
 */
export function ChecksList({
  view,
  names,
  onShowOnPlan,
  vastu,
  before,
  reviewNotes,
}: {
  view: ChecksView;
  names: Readonly<Record<string, string>>;
  onShowOnPlan: (elementIds: string[], levelId: string | null) => void;
  /**
   * BF-193 (D-BF-1932): the Vastu section, after the building checks and apart from them. It gets
   * the same "Show on plan" (which closes the list).
   */
  vastu?: (
    showOnPlan: (elementIds: string[], levelId: string | null) => void,
    say?: (words: string) => void,
  ) => ReactNode;
  /** BF-141 item 1: the professional review line, in the checks area (laptop and phone). */
  before?: ReactNode;
  /** BF-141 item 6: reviewer comments by finding key. */
  reviewNotes?: ReadonlyMap<string, string[]>;
}) {
  const [notesOpen, setNotesOpen] = useState(false);
  const issues = view.cards.filter((c) => c.status === 'important_issue');
  const attention = view.cards.filter((c) => c.status === 'needs_attention');
  const notes = view.cards.filter((c) => c.status === 'looks_good');
  const section = (
    key: keyof typeof CHECK_SECTION_HEADS,
    list: readonly (FindingCardData | NotCheckedItem)[],
  ) =>
    list.length ? (
      <section className={styles.checksSection} aria-label={CHECK_SECTION_HEADS[key]}>
        <h3 className={styles.h3}>{CHECK_SECTION_HEADS[key]}</h3>
        {list.map((c) => (
          <FindingCard
            key={c.key}
            card={c}
            names={names}
            onShowOnPlan={onShowOnPlan}
            {...(reviewNotes ? { reviewNotes } : {})}
          />
        ))}
      </section>
    ) : null;
  return (
    <div className={styles.checksList} data-testid="checks-list">
      <p className={styles.checksScreening}>{CHECKS_SCREENING_LINE}</p>
      {before}
      {view.empty ? (
        <p className={styles.muted}>{CHECKS_COPY['checks.empty']}</p>
      ) : (
        <>
          {/* BF-121: which rules these checks used, above the cards. */}
          <RuleSetCard sets={view.rule_sets} />
          {section('important_issue', issues)}
          {section('needs_attention', attention)}
          {section('not_checked', view.not_checked)}
          <section className={styles.checksSection} aria-label={CHECK_SECTION_HEADS.looks_good}>
            <h3 className={styles.h3}>{CHECK_SECTION_HEADS.looks_good}</h3>
            <p className={styles.muted}>{CHECKS_COPY['checks.ok_rest']}</p>
            {notes.length ? (
              <>
                <button
                  type="button"
                  className={styles.linkBtn}
                  aria-expanded={notesOpen}
                  onClick={() => setNotesOpen((o) => !o)}
                >
                  {notesOpen
                    ? CHECKS_COPY['checks.notes_hide']
                    : notes.length === 1
                      ? CHECKS_COPY['checks.notes_show_one']
                      : CHECKS_COPY['checks.notes_show'].replace('{n}', String(notes.length))}
                </button>
                {notesOpen ? (
                  <div aria-label={CHECKS_COPY['checks.notes']} role="group">
                    {notes.map((c) => (
                      <FindingCard
                        key={c.key}
                        card={c}
                        names={names}
                        onShowOnPlan={onShowOnPlan}
                        {...(reviewNotes ? { reviewNotes } : {})}
                      />
                    ))}
                  </div>
                ) : null}
              </>
            ) : null}
          </section>
        </>
      )}
      {vastu ? vastu(onShowOnPlan) : null}
    </div>
  );
}
