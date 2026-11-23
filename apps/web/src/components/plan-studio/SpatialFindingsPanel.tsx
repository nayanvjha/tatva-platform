'use client';

import type { SpatialFindingColour, SpatialSeverity, SpatialFinding } from '@tatva/contracts';
import { CircleCheck, MapPin, Sun, TriangleAlert, Wrench } from 'lucide-react';
import type { ComponentType } from 'react';
import styles from './spatial-index.module.css';

/**
 * SI-004: the read-only findings list drawn from the Spatial Intelligence index. Each finding names
 * where it is, how serious it is (colour, icon and a word, never colour alone, D-SI-08), one plain
 * statement, the method and confidence behind it, and whether it is structural (needs professional
 * review). Presentational only: it takes findings the deterministic `@tatva/design` engine selected
 * (`selectFindings`). A model never sets a finding. The on-plan overlay (highlighting the room on the
 * drawing) is wired through `onShowOnPlan`; the drawn overlay itself is a later step.
 */

const ICON_BY_NAME: Record<string, ComponentType<{ size?: number; 'aria-hidden'?: boolean }>> = {
  alert: TriangleAlert,
  wrench: Wrench,
  check: CircleCheck,
  sun: Sun,
};

const SEVERITY_WORD: Record<SpatialSeverity, string> = {
  critical: 'Serious',
  improvement: 'Room to improve',
  resolved: 'Well resolved',
  environmental: 'Worth a look',
};

function Icon({ name, colour }: { name: string; colour: SpatialFindingColour }) {
  const C = ICON_BY_NAME[name] ?? TriangleAlert;
  return (
    <span className={styles.dot} data-colour={colour}>
      <C size={14} aria-hidden={true} />
    </span>
  );
}

export function SpatialFindingsPanel({
  findings,
  onShowOnPlan,
  showOnPlan,
  onToggleShowOnPlan,
}: {
  findings: readonly SpatialFinding[];
  /** Highlights the finding's room on the drawing. When absent, no "Show on plan" button is shown. */
  onShowOnPlan?: (roomId: string, levelId: string | null) => void;
  /** SI-004: whether all findings are currently drawn on the plan. */
  showOnPlan?: boolean;
  /** SI-004: toggle drawing every room-scoped finding on the plan at once. */
  onToggleShowOnPlan?: () => void;
}) {
  const hasRoomFindings = findings.some((f) => f.roomId);
  return (
    <section className={styles.section} aria-label="Spatial findings">
      <div>
        <h3 className={styles.sectionTitle}>What stands out</h3>
        <p className={styles.lead}>Estimated from the plan. Not a professional assessment.</p>
      </div>
      {onToggleShowOnPlan && hasRoomFindings && (
        <button
          type="button"
          className={styles.showBtn}
          aria-pressed={showOnPlan ? true : false}
          onClick={onToggleShowOnPlan}
        >
          {showOnPlan ? 'Hide findings on the plan' : 'Show findings on the plan'}
        </button>
      )}
      {findings.length === 0 ? (
        <p className={styles.empty}>Nothing stands out on this plan yet.</p>
      ) : (
        <ul className={styles.list}>
          {findings.map((f) => (
            <li key={f.id} className={styles.item} data-testid="si-finding">
              <div className={styles.itemHead}>
                <Icon name={f.icon} colour={f.colour} />
                <div>
                  <p className={styles.statement}>{f.statement}</p>
                  <span className={styles.severity}>{SEVERITY_WORD[f.severity]}</span>
                </div>
              </div>
              {f.roomName && (
                <span className={styles.where}>
                  <MapPin size={12} aria-hidden={true} /> {f.roomName}
                </span>
              )}
              <div className={styles.meta}>
                <span className={styles.chip} data-method={f.method}>
                  {f.method}
                </span>
                <span className={styles.chip}>confidence: {f.confidence}</span>
                {f.needsProfessionalReview && (
                  <span className={styles.review}>needs professional review</span>
                )}
              </div>
              <p className={styles.reason}>{f.reason}</p>
              {onShowOnPlan && f.roomId && (
                <button
                  type="button"
                  className={styles.showBtn}
                  onClick={() => onShowOnPlan(f.roomId!, f.levelId)}
                >
                  Show on plan
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
