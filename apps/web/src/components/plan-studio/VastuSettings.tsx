'use client';

import {
  alsoCheckedVastuRows,
  proposedVastuRows,
  VASTU_PROPOSED_TEXT,
  vastuSettingRows,
  vastuTraditionName,
  type VastuSettings as Settings,
} from '@tatva/design';
import { useId } from 'react';
import styles from './studio.module.css';

/** BF-193: the Advanced Vastu settings words (copy deck `vastu.settings_*`, BF-193). */
export const VASTU_SETTINGS_COPY = {
  title: 'Vastu settings',
  tradition: 'Tradition used',
  tradition_locked:
    'One tradition for now: popular practice from dated guides. Older texts that differ are shown as notes.',
  rules: 'Preferences to check',
  also: 'Also checked when Vastu is on',
  proposed: 'Proposed, not yet in use',
  zones: 'Show Vastu zones on the plan',
  zones_unavailable:
    'Vastu zones need a direction. Set which way the front faces, or set north on the compass.',
  off_note: 'Vastu is not switched on for this plan, so these preferences are not checked.',
} as const;

/**
 * BF-193 (D-BF-1935, REVIEW): Advanced editing only. "Tradition used" (one choice: SD-13 option
 * A; the control is disabled with the reason), a switch per active rule (writes
 * `vastu_preferences`), the "Proposed, not yet in use" list (read-only, from
 * `proposedVastuRules()`), and "Show Vastu zones on the plan" (off by default; unavailable without
 * a direction, with the reason).
 */
export function VastuSettings({
  settings,
  onPreferences,
  showZones,
  onShowZones,
  zonesAvailable,
}: {
  settings: Settings;
  /** Absent: the switches are read-only (the plan has nowhere to keep them). */
  onPreferences?: (ids: string[]) => void;
  showZones: boolean;
  onShowZones: (on: boolean) => void;
  zonesAvailable: boolean;
}) {
  const traditionId = useId();
  const rows = vastuSettingRows(settings);
  const proposed = proposedVastuRows();
  const also = alsoCheckedVastuRows();
  const on = settings.vastu_mode === 'follow' || settings.vastu_mode === 'practical';
  return (
    <section
      className={styles.vastuSection}
      aria-label={VASTU_SETTINGS_COPY.title}
      data-testid="vastu-settings"
    >
      <h3 className={styles.h3}>{VASTU_SETTINGS_COPY.title}</h3>
      <label className={styles.field} htmlFor={traditionId}>
        <span>{VASTU_SETTINGS_COPY.tradition}</span>
        <select
          id={traditionId}
          className={styles.select}
          disabled
          value="default"
          aria-describedby={`${traditionId}-why`}
        >
          <option value="default">{vastuTraditionName('default')}</option>
        </select>
      </label>
      <p id={`${traditionId}-why`} className={styles.caption}>
        {VASTU_SETTINGS_COPY.tradition_locked}
      </p>
      <fieldset className={styles.field}>
        <legend className={styles.h3}>{VASTU_SETTINGS_COPY.rules}</legend>
        {!on ? <p className={styles.muted}>{VASTU_SETTINGS_COPY.off_note}</p> : null}
        {rows.map((r) => (
          <label key={r.rule_id} className={styles.row}>
            <input
              type="checkbox"
              role="switch"
              checked={r.on}
              disabled={!onPreferences}
              aria-checked={r.on}
              onChange={(e) => {
                const now = rows.filter((x) => x.on).map((x) => x.rule_id);
                onPreferences?.(
                  rows
                    .map((x) => x.rule_id)
                    .filter((id) => (id === r.rule_id ? e.target.checked : now.includes(id))),
                );
              }}
            />
            <span>{r.title}</span>
          </label>
        ))}
      </fieldset>
      {/* BF-195 (D-BF-1953): the option A rules follow the Vastu switch as one set. */}
      <section aria-label={VASTU_SETTINGS_COPY.also}>
        <h4 className={styles.findingTitle}>{VASTU_SETTINGS_COPY.also}</h4>
        <ul className={styles.list} data-testid="vastu-also-checked">
          {also.map((p) => (
            <li key={p.rule_id} className={styles.caption}>
              {p.text}
            </li>
          ))}
        </ul>
      </section>
      <section aria-label={VASTU_SETTINGS_COPY.proposed}>
        <h4 className={styles.findingTitle}>{VASTU_SETTINGS_COPY.proposed}</h4>
        <ul className={styles.list} data-testid="vastu-proposed">
          {proposed.map((p) => (
            <li key={p.rule_id} className={styles.caption}>
              {p.text} <span className={styles.findingVerified}>{VASTU_PROPOSED_TEXT}</span>
            </li>
          ))}
        </ul>
      </section>
      <label className={styles.row}>
        <input
          type="checkbox"
          role="switch"
          checked={showZones && zonesAvailable}
          aria-checked={showZones && zonesAvailable}
          disabled={!zonesAvailable}
          onChange={(e) => onShowZones(e.target.checked)}
        />
        <span>{VASTU_SETTINGS_COPY.zones}</span>
      </label>
      {!zonesAvailable ? (
        <p className={styles.caption}>{VASTU_SETTINGS_COPY.zones_unavailable}</p>
      ) : null}
    </section>
  );
}
