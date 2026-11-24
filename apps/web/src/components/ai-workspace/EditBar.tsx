'use client';

/*
 * ARD 09 (prompt 09 E.Frontend web 3, G; 02-SCREEN-SPECS 4.5): the edit bar of region edit mode.
 * The type of change (Material, Colour, Replace, Remove, Add, Lighting), the words with a counter,
 * one optional inspiration photo from the project's ready references, the scope line, and "Make
 * this change" with the uses line from `edit_uses`. While it cannot run the button stays focusable
 * (`aria-disabled`) and the line under it says why: not set up, offline, being sent, another
 * change running, no uses left, nothing selected (Lighting needs no selection), no words yet.
 */

import type { EditKind, WorkspaceReference, WorkspaceUses } from '@tatva/contracts';
import { useId } from 'react';
import { EDIT_KINDS } from './mask-model';
import { RadioGroup } from './RadioGroup';
import { t, type WsKey } from './workspace-copy';
import { shortDate } from './workspace-model';
import styles from './workspace.module.css';

export interface EditBarInput {
  editsState: 'on' | 'not_set_up';
  online: boolean;
  submitting: boolean;
  /** Another edit of this project is still being made. */
  busy: boolean;
  kind: EditKind;
  hasSelection: boolean;
  instruction: string;
  uses: WorkspaceUses | null;
  /** A 429 answer's reset time (undefined: none). */
  limitAt?: string | null;
}

export interface EditBarState {
  label: string;
  disabled: boolean;
  /** The reason it cannot run, or the uses line. */
  line: string | null;
  scope: 'whole' | 'local';
}

/** The button's label, state and line, from the inputs only (unit tested). */
export function editBarState(i: EditBarInput): EditBarState {
  const scope = i.kind === 'lighting' && !i.hasSelection ? 'whole' : 'local';
  const base = { label: t('ws.edit.apply'), scope } as const;
  const out = (line: string | null, disabled = true, label = base.label): EditBarState => ({
    ...base,
    label,
    disabled,
    line,
  });
  if (i.editsState === 'not_set_up') return out(t('ws.edit.not_set_up'));
  if (!i.online) return out(t('ws.edit.offline'));
  if (i.submitting) return out(null, true, t('ws.edit.submitting'));
  if (i.busy) return out(t('ws.edit.busy'));
  const limitAt =
    i.limitAt !== undefined
      ? i.limitAt
      : i.uses?.remaining === 0
        ? (i.uses.reset_at ?? null)
        : undefined;
  if (limitAt !== undefined)
    return out(
      limitAt
        ? t('ws.edit.limit', { date: shortDate(limitAt) })
        : t('ws.err.ai_limit_reached_no_date'),
    );
  if (!i.hasSelection && i.kind !== 'lighting') return out(t('ws.edit.select_first'));
  if (!i.instruction.trim()) return out(t('ws.edit.instruction'));
  return out(usesLine(i.uses), false);
}

function usesLine(uses: WorkspaceUses | null): string | null {
  if (!uses || uses.remaining === undefined) return null;
  return uses.reset_at
    ? t('ws.edit.uses', { remaining: uses.remaining, date: shortDate(uses.reset_at) })
    : t('ws.edit.uses_no_date', { remaining: uses.remaining });
}

const KIND_KEYS: Record<EditKind, WsKey> = {
  material: 'ws.edit.kind.material',
  colour: 'ws.edit.kind.colour',
  replace: 'ws.edit.kind.replace',
  remove: 'ws.edit.kind.remove',
  add: 'ws.edit.kind.add',
  lighting: 'ws.edit.kind.lighting',
};

export function EditBar({
  state,
  kind,
  onKind,
  instruction,
  onInstruction,
  max,
  references,
  referenceId,
  onReference,
  error,
  onApply,
  onCancel,
}: {
  state: EditBarState;
  kind: EditKind;
  onKind: (k: EditKind) => void;
  instruction: string;
  onInstruction: (text: string) => void;
  /** `limits.prompt_max_chars`. */
  max: number;
  /** The project's ready inspiration photos (one may be used). */
  references: readonly WorkspaceReference[];
  referenceId: string | null;
  onReference: (id: string | null) => void;
  /** A refusal or failure line, shown above the button. */
  error: string | null;
  onApply: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const kindLabelId = `${id}-kind`;
  const fieldId = `${id}-words`;
  const counterId = `${id}-counter`;
  const lineId = `${id}-line`;
  const refId = `${id}-ref`;
  const scopeId = `${id}-scope`;
  return (
    <section className={styles.editBar} aria-labelledby={`${id}-title`} data-edit-bar="">
      <h2 id={`${id}-title`} className="t-title-3">
        {t('ws.edit.title')}
      </h2>
      <div className={styles.editPanel}>
        <p id={kindLabelId} className={styles.label}>
          {t('ws.edit.kind_label')}
        </p>
        <RadioGroup
          label={t('ws.edit.kind_label')}
          choices={EDIT_KINDS.map((k) => ({ value: k, label: t(KIND_KEYS[k]) }))}
          value={kind}
          onChange={onKind}
        />
      </div>
      <div className={styles.editPanel}>
        <label htmlFor={fieldId} className={styles.label}>
          {t('ws.edit.instruction')}
        </label>
        <textarea
          id={fieldId}
          className={styles.textarea}
          value={instruction}
          maxLength={max}
          placeholder={t('ws.edit.instruction_placeholder')}
          aria-describedby={counterId}
          onChange={(e) => onInstruction(e.target.value.slice(0, max))}
        />
        <p id={counterId} className={styles.counter}>
          {t('ws.edit.counter', { n: instruction.length, max })}
        </p>
      </div>
      {references.length > 0 ? (
        <div className={styles.editPanel}>
          <label htmlFor={refId} className={styles.label}>
            {t('ws.edit.reference')}
          </label>
          <select
            id={refId}
            className={styles.input}
            value={referenceId ?? ''}
            onChange={(e) => onReference(e.target.value || null)}
          >
            <option value="">{t('ws.edit.reference_none')}</option>
            {references.map((r, i) => (
              <option key={r.id} value={r.id}>
                {t('ws.refs.alt', { n: i + 1 })}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <p id={scopeId} className={styles.help} data-scope={state.scope}>
        {state.scope === 'whole' ? t('ws.edit.whole_scope') : t('ws.edit.rest_kept')}
      </p>
      {error ? (
        <p className={styles.error} role="alert" data-edit-error="">
          {error}
        </p>
      ) : null}
      <div className={styles.editPanel}>
        <button
          type="button"
          className={styles.genButton}
          aria-disabled={state.disabled || undefined}
          aria-describedby={[state.line ? lineId : null, scopeId].filter(Boolean).join(' ')}
          data-edit-action="apply-edit"
          onClick={() => {
            if (!state.disabled) onApply();
          }}
        >
          {state.label}
        </button>
        {state.line ? (
          <p id={lineId} className={styles.genLine} role="status" aria-live="polite">
            {state.line}
          </p>
        ) : null}
        <button type="button" className={styles.iconButton} onClick={onCancel}>
          {t('ws.edit.cancel')}
        </button>
      </div>
    </section>
  );
}
