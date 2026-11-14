'use client';

import type { HomeRequirements, RequirementField } from '@tatva/contracts';
import { Pencil, Plus } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { CONV_COPY as C, fill } from './copy';
import styles from './conversation.module.css';
import { LineEditor, type SetRequirementCall } from './LineEditor';
import {
  BADGE_TEXT,
  isEditable,
  type LineBadge,
  lineName,
  quoteText,
  type UnderstandingLine,
} from './understanding';

const BADGE_CLASS: Record<LineBadge, string | undefined> = {
  said: styles.badgeSaid,
  assumed: styles.badgeAssumed,
  unknown: styles.badgeUnknown,
};

/** BF-032: what the editable card needs from the conversation. */
export interface CardEditing {
  requirements: HomeRequirements;
  /** Applies one line's change; returns an error to show by the line, or null when saved. */
  onSave: (field: RequirementField, call: SetRequirementCall) => string | null;
  /** True while an editor is open (the phone sheet rises to full). */
  onEditing?: (open: boolean) => void;
  /** Fields the brief still needs (`briefFromRequirements`); empty when designs can be made. */
  needs: readonly RequirementField[];
  /** "Looks right, make my designs". */
  onGo: () => void;
  /** Reading or generating: nothing can be changed or pressed. */
  busy: boolean;
}

/**
 * BF-021: "Here is what I understood". A list with one item per line; each line has exactly one
 * badge as text ("You said", "Tatva assumed", "Not known yet"), not colour alone, and a "You said"
 * line shows the person's words in smaller text. All text is rendered as text, never as markup.
 *
 * BF-032 (D-BF-0321, REVIEW): with `editing`, the card is the confirm step. Each line a person can
 * change has "Change" (or "Add" on a "Not known yet" line), named for its line ("Change plot
 * size"); one editor opens inline at a time and the other lines stay read-only. Focus moves into
 * the editor and back to the line's button on Save or Cancel. The one bronze button, "Looks right,
 * make my designs", works only when the brief can be made; otherwise it says why and moves focus
 * to the missing line's "Add".
 */
export function UnderstandingCard({
  lines,
  editing,
}: {
  lines:
    readonly Pick<UnderstandingLine, 'text' | 'badge' | 'quote'>[] | readonly UnderstandingLine[];
  editing?: CardEditing;
}) {
  const [open, setOpen] = useState<RequirementField | null>(null);
  const buttons = useRef(new Map<RequirementField, HTMLButtonElement>());
  const returnFocus = useRef<RequirementField | null>(null);

  useLayoutEffect(() => {
    const f = returnFocus.current;
    if (!f || open) return;
    returnFocus.current = null;
    buttons.current.get(f)?.focus();
  });

  const close = (field: RequirementField) => {
    returnFocus.current = field;
    setOpen(null);
    editing?.onEditing?.(false);
  };

  const needs = editing?.needs ?? [];
  const reasonId = 'understanding-needs';

  return (
    <div className={styles.ucard}>
      <p className={styles.body}>{C['understanding.title']}</p>
      {editing ? <p className={styles.uintro}>{C['understanding.intro']}</p> : null}
      <ul className={styles.ulines}>
        {lines.map((l, i) => {
          const field = 'field' in l ? l.field : null;
          const canEdit = !!editing && field !== null && isEditable(editing.requirements, field);
          const name = field ? lineName(field) : '';
          return (
            <li key={field ?? i} className={styles.uline} data-badge={l.badge}>
              <span className={styles.utext}>{l.text}</span>
              <span className={`${styles.badge} ${BADGE_CLASS[l.badge] ?? ''}`}>
                {BADGE_TEXT[l.badge]}
              </span>
              {canEdit && field ? (
                <button
                  type="button"
                  ref={(el) => {
                    if (el) buttons.current.set(field, el);
                    else buttons.current.delete(field);
                  }}
                  className={`${styles.btn} ${styles.btnGhost} ${styles.uedit}`}
                  aria-label={fill(
                    C[l.badge === 'unknown' ? 'understanding.add_aria' : 'understanding.edit_aria'],
                    { field: name },
                  )}
                  aria-expanded={open === field}
                  disabled={editing.busy || (open !== null && open !== field)}
                  onClick={() => {
                    setOpen(field);
                    editing.onEditing?.(true);
                  }}
                >
                  {l.badge === 'unknown' ? (
                    <Plus size={16} aria-hidden="true" />
                  ) : (
                    <Pencil size={16} aria-hidden="true" />
                  )}
                  {l.badge === 'unknown' ? C['understanding.add_value'] : C['understanding.edit']}
                </button>
              ) : null}
              {l.badge === 'said' && l.quote ? (
                <span className={styles.uquote}>{quoteText(l.quote)}</span>
              ) : null}
              {editing && field && open === field ? (
                <div className={styles.ueditor}>
                  <LineEditor
                    field={field}
                    requirements={editing.requirements}
                    name={name}
                    onCancel={() => close(field)}
                    onSave={(call) => {
                      const error = editing.onSave(field, call);
                      if (!error) close(field);
                      return error;
                    }}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {editing ? (
        <div className={styles.ugo}>
          {needs.length ? (
            <p id={reasonId} className={styles.uintro}>
              {needs.includes('plot')
                ? C['understanding.needs_plot']
                : C['understanding.needs_more']}
            </p>
          ) : null}
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            aria-disabled={needs.length > 0 || editing.busy || open !== null || undefined}
            aria-describedby={needs.length ? reasonId : undefined}
            onClick={() => {
              if (editing.busy || open !== null) return;
              if (needs.length) {
                const first = needs.find((f) => buttons.current.has(f));
                if (first) buttons.current.get(first)?.focus();
                return;
              }
              editing.onGo();
            }}
          >
            {C['understanding.go']}
          </button>
        </div>
      ) : null}
    </div>
  );
}
