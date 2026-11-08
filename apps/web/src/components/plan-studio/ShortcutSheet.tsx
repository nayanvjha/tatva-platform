'use client';

import { useMemo } from 'react';
import { Modal } from './Modal';
import { formatKeys, GROUP_ORDER, isMac, SHORTCUTS } from './shortcuts';
import styles from './studio.module.css';

/**
 * The shortcut sheet (DS-029, spec S30): every shortcut in the registry, by group, with the keys
 * for this computer (Cmd on a Mac, Ctrl elsewhere). Opened with ? or the Shortcuts button.
 */
export function ShortcutSheet({
  open,
  onClose,
  singleKeys = true,
  onSingleKeys,
}: {
  open: boolean;
  onClose: () => void;
  /** DS-030: single character shortcuts on (SC 2.1.4), kept on this device. */
  singleKeys?: boolean;
  onSingleKeys?: (on: boolean) => void;
}) {
  const mac = useMemo(() => isMac(), []);
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" wide>
      <p className={styles.caption}>
        {`Shown for ${mac ? 'a Mac (Cmd)' : 'Windows, Linux and ChromeOS (Ctrl)'}. Shortcuts do nothing while you type in a field.`}
      </p>
      {onSingleKeys ? (
        <label className={styles.row}>
          <input
            type="checkbox"
            checked={singleKeys}
            onChange={(e) => onSingleKeys(e.target.checked)}
            data-testid="single-keys"
          />
          <span>
            Single-key shortcuts (tool letters, ?, [ and ]). Turn off if you use speech input or
            keys get pressed by accident. Kept on this device. J and K still move between plan items
            while the plan has focus.
          </span>
        </label>
      ) : null}
      <div className={styles.sheetGroups}>
        {GROUP_ORDER.map((g) => {
          const rows = SHORTCUTS.filter((s) => s.group === g);
          if (!rows.length) return null;
          return (
            <section key={g} className={styles.sheetGroup} aria-labelledby={`sheet-${g}`}>
              <h3 id={`sheet-${g}`} className={styles.h3}>
                {g}
              </h3>
              <table className={styles.table}>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id} data-shortcut={s.id}>
                      <th scope="row">{s.label}</th>
                      <td className={styles.sheetKeys}>{formatKeys(s, mac)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
    </Modal>
  );
}
