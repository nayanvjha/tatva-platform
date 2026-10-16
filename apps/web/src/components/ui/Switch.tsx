'use client';

import styles from './controls.module.css';

/**
 * Switch (kit k-switch): 44 × 24 track with a 20 knob; on is the bronze fill. A real
 * role="switch" button named by `label` ("Modular kitchen design, active"). The console never
 * flips it optimistically: `onRequest` asks for the change (a ReasonDialog), and `checked` moves
 * only once the server has answered.
 */
export function Switch({
  checked,
  label,
  disabled = false,
  describedBy,
  onRequest,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  describedBy?: string;
  onRequest?: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-describedby={describedBy}
      className={styles.switch}
      onClick={() => {
        if (!disabled) onRequest?.(!checked);
      }}
    >
      <span className={styles.knob} aria-hidden="true" />
    </button>
  );
}
