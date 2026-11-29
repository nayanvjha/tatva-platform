import {
  OUTPUT_LEVEL_HINTS,
  OUTPUT_LEVEL_LABELS,
  type OutputLevel,
} from '@tatva/contracts';
import styles from './OutputLevelBadge.module.css';

/**
 * Scenario 2 W1.01: the one output level badge on the web. The words come first ("Level 1: Visual
 * idea only"); opening it (click, tap, Enter or Space: a native disclosure, so it is reachable by
 * keyboard) shows what the level proves and what it does not. The level is never chosen here: the
 * caller passes the server's value or the shared `outputLevel` rule's.
 * Nothing renders without a level, so a loading screen never shows a wrong one.
 */
export function OutputLevelBadge({
  level,
  reason,
}: {
  level: OutputLevel | null | undefined;
  reason?: string | null;
}) {
  if (level == null) return null;
  const label = OUTPUT_LEVEL_LABELS[level];
  return (
    <details className={styles.badge} data-output-level={level} title={OUTPUT_LEVEL_HINTS[level]}>
      <summary className={styles.label} aria-label={label}>
        {label}
      </summary>
      <p className={styles.hint}>
        {OUTPUT_LEVEL_HINTS[level]}
        {reason ? ` (${reason})` : null}
      </p>
    </details>
  );
}
