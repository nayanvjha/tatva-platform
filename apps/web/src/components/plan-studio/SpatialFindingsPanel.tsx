'use client';

import type {
  SpatialExplainResult,
  SpatialFindingColour,
  SpatialSeverity,
  SpatialFinding,
} from '@tatva/contracts';
import { CircleCheck, MapPin, Sun, TriangleAlert, Wrench } from 'lucide-react';
import { type ComponentType, useState } from 'react';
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
  onExplain,
}: {
  findings: readonly SpatialFinding[];
  /** Highlights the finding's room on the drawing. When absent, no "Show on plan" button is shown. */
  onShowOnPlan?: (roomId: string, levelId: string | null) => void;
  /** SI-004: whether all findings are currently drawn on the plan. */
  showOnPlan?: boolean;
  /** SI-004: toggle drawing every room-scoped finding on the plan at once. */
  onToggleShowOnPlan?: () => void;
  /**
   * SI-008: explain one finding in plain words (an account plan only; the server recomputes it).
   * When absent, no "Explain" button is shown and the engine's reason stands on its own.
   */
  onExplain?: (findingId: string) => Promise<SpatialExplainResult | null>;
}) {
  const [explained, setExplained] = useState<
    Record<string, { busy: boolean; result: SpatialExplainResult | null; failed: boolean }>
  >({});
  const explain = async (id: string) => {
    if (!onExplain) return;
    setExplained((e) => ({ ...e, [id]: { busy: true, result: null, failed: false } }));
    const result = await onExplain(id);
    setExplained((e) => ({ ...e, [id]: { busy: false, result, failed: result === null } }));
  };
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
              {onExplain && !explained[f.id]?.result && (
                <button
                  type="button"
                  className={styles.showBtn}
                  disabled={explained[f.id]?.busy}
                  onClick={() => void explain(f.id)}
                >
                  {explained[f.id]?.busy ? 'Explaining…' : 'Explain in plain words'}
                </button>
              )}
              {explained[f.id]?.failed && (
                <p className={styles.empty} role="status">
                  Could not explain this just now. The reason above still holds.
                </p>
              )}
              {explained[f.id]?.result && (
                <div className={styles.explained} data-testid="si-explanation">
                  <p className={styles.reason}>{explained[f.id]!.result!.explanation}</p>
                  <p className={styles.lead}>
                    {explained[f.id]!.result!.reader === 'model'
                      ? "Worded by an AI model from Tatva's own explanation; the numbers are Tatva's."
                      : "Tatva's own explanation."}{' '}
                    {explained[f.id]!.result!.caveat}
                  </p>
                  {explained[f.id]!.result!.fallbackReason === 'consent_required' && (
                    <p className={styles.lead}>Agree to AI help in your account to have this reworded.</p>
                  )}
                </div>
              )}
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
