'use client';

/*
 * ARD 07 (prompt 07 E.17, E.18 and G), both inside Fine-tune:
 * - "What Tatva remembers for this room": the project's preferences as removable chips, with Clear.
 *   Empty: "Tatva learns from the concepts you keep". The preferences are server-owned: only these
 *   two actions send them (the whole object, minus the chip or all empty), never a routine save.
 * - "Show Vastu guidance (optional)": a switch saved with the draft (`settings.vastu`). When on, a
 *   labelled panel with the server's lines and always its footer; with no lines, "No common Vastu
 *   guidance for this room type" and Turn off.
 */

import {
  styleSpec,
  type WorkspacePreferences,
  type WorkspaceStyleItem,
  type WorkspaceVastu,
} from '@tatva/contracts';
import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { t } from './workspace-copy';
import {
  clearedPreferences,
  preferenceChips,
  slugWords,
  withoutChip,
  type PrefChip,
} from './workspace-model';
import styles from './workspace.module.css';

/** A style slug as the card's name: the loaded list, else the contracts spec, else the words. */
export function styleNameOf(items: readonly WorkspaceStyleItem[]) {
  return (slug: string) =>
    items.find((s) => s.slug === slug)?.display_name ??
    styleSpec(slug)?.display_name ??
    slugWords(slug);
}

export function PreferencesSection({
  preferences,
  styleItems,
  onEdit,
  disabled,
}: {
  preferences: WorkspacePreferences | null;
  styleItems: readonly WorkspaceStyleItem[];
  onEdit: (next: WorkspacePreferences) => Promise<boolean>;
  disabled: boolean;
}) {
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const chips = preferenceChips(preferences, styleNameOf(styleItems));

  const send = async (next: WorkspacePreferences) => {
    if (busy || disabled) return;
    setBusy(true);
    setFailed(false);
    const ok = await onEdit(next);
    setBusy(false);
    setFailed(!ok);
  };
  const remove = (chip: PrefChip) => preferences && void send(withoutChip(preferences, chip));

  return (
    <section className={styles.fineRow} aria-labelledby={headingId} data-prefs="">
      <h4 id={headingId} className={styles.label}>
        {t('ws.prefs.title')}
      </h4>
      {chips.length === 0 ? (
        <p className={styles.help}>{t('ws.prefs.empty')}</p>
      ) : (
        <>
          <ul className={styles.prefChips} aria-busy={busy || undefined}>
            {chips.map((c) => (
              <li key={c.key} className={styles.prefChip} data-pref={c.list}>
                <span>{c.label}</span>
                <button
                  type="button"
                  className={styles.prefRemove}
                  aria-label={t('ws.prefs.remove', { item: c.label })}
                  disabled={disabled || busy}
                  onClick={() => remove(c)}
                >
                  <X size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
          <div>
            <button
              type="button"
              className={styles.linkButton}
              disabled={disabled || busy}
              onClick={() => void send(clearedPreferences())}
            >
              {t('ws.prefs.clear')}
            </button>
          </div>
        </>
      )}
      <p className={styles.error} role="status">
        {failed ? t('ws.prefs.failed') : ''}
      </p>
    </section>
  );
}

export function VastuSection({
  on,
  vastu,
  onChange,
  disabled,
}: {
  on: boolean;
  /** The server's panel; null while the change is being saved (or when it is off). */
  vastu: WorkspaceVastu | null;
  onChange: (on: boolean) => void;
  disabled: boolean;
}) {
  const id = useId();
  return (
    <div className={styles.fineRow} data-vastu-row="">
      <label className={styles.switchRow} htmlFor={`${id}-toggle`}>
        <input
          id={`${id}-toggle`}
          type="checkbox"
          role="switch"
          className={styles.switch}
          checked={on}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{t('ws.vastu.toggle')}</span>
      </label>
      {on ? (
        <section className={styles.vastuPanel} aria-labelledby={`${id}-title`} data-vastu="">
          <h4 id={`${id}-title`} className={styles.label}>
            {t('ws.vastu.title')}
          </h4>
          {vastu === null ? (
            <p className={styles.help} role="status">
              {t('ws.vastu.loading')}
            </p>
          ) : (
            <>
              {vastu.lines.length > 0 ? (
                <ul className={styles.whyList}>
                  {vastu.lines.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              ) : (
                <div className={styles.row}>
                  <p className={styles.help}>{t('ws.vastu.none')}</p>
                  <button
                    type="button"
                    className={styles.iconButton}
                    disabled={disabled}
                    onClick={() => onChange(false)}
                  >
                    {t('ws.vastu.turn_off')}
                  </button>
                </div>
              )}
              <p className={styles.meta} data-vastu-footer="">
                {vastu.footer}
              </p>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
