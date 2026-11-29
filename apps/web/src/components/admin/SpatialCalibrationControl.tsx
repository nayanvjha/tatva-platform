'use client';

import { calibrationAllowsAssessment, SpatialCalibrationSetting } from '@tatva/contracts';
import { useState } from 'react';
import { adminSend, isSignedOut } from '@/lib/admin-client';
import { useToast } from '../ui/Toast';
import styles from './operations.module.css';
import { ReasonDialog } from './ReasonDialog';

/**
 * SI-008 (D-SI-16): edit the Spatial Intelligence calibration record. Super admin only (the API
 * checks too). The "professional assessment" wording appears only when the index is calibrated
 * against architects AND the founder has signed off; until both are recorded, every Spatial screen
 * says "Estimated from the plan. Not a professional assessment." Saving asks for a C1 reason and is
 * audited (`settings.update`).
 */
export function SpatialCalibrationControl({ initial }: { initial: SpatialCalibrationSetting }) {
  const toast = useToast();
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = SpatialCalibrationSetting.safeParse(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const allowed = calibrationAllowsAssessment(saved);

  async function confirm(reason: string) {
    if (!parsed.success) return;
    setSaving(true);
    setError(null);
    try {
      const next = await adminSend(
        'PUT',
        '/spatial/calibration',
        parsed.data,
        SpatialCalibrationSetting,
        reason,
      );
      setSaved(next);
      setDraft(next);
      setAsking(false);
      toast('Calibration record saved');
    } catch (err) {
      if (!isSignedOut(err)) setError('The calibration record could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className={styles.region}
      aria-label="Spatial calibration"
      data-testid="si-calibration"
    >
      <p className="t-title-3" data-testid="si-assessment-state">
        {allowed
          ? 'The index may be called a professional assessment.'
          : 'The index is shown as an estimate, not a professional assessment.'}
      </p>
      <p className="t-small">
        Both are needed before the wording changes: architects have rated a spread of plans and the
        weights match them (calibrated), and the founder has signed off.
      </p>

      <label className={styles.setRow}>
        <input
          type="checkbox"
          checked={draft.calibrated}
          onChange={(e) => setDraft({ ...draft, calibrated: e.target.checked })}
        />
        <span>Calibrated against architects</span>
      </label>
      <label className={styles.setRow}>
        <input
          type="checkbox"
          checked={draft.founderApproved}
          onChange={(e) => setDraft({ ...draft, founderApproved: e.target.checked })}
        />
        <span>Founder has signed off</span>
      </label>
      <label className={styles.setRow}>
        <span>Architects who rated the set</span>
        <input
          type="number"
          min={0}
          max={1000}
          value={draft.architectCount}
          onChange={(e) => setDraft({ ...draft, architectCount: Number(e.target.value) })}
        />
      </label>
      <label className={styles.setRow}>
        <span>Agreement with the architects (0 to 1, blank before calibration)</span>
        <input
          type="number"
          min={0}
          max={1}
          step={0.01}
          value={draft.agreement ?? ''}
          onChange={(e) =>
            setDraft({
              ...draft,
              agreement: e.target.value === '' ? null : Number(e.target.value),
            })
          }
        />
      </label>
      <label className={styles.setRow}>
        <span>Note</span>
        <textarea
          maxLength={400}
          value={draft.note ?? ''}
          onChange={(e) =>
            setDraft({ ...draft, note: e.target.value === '' ? null : e.target.value })
          }
        />
      </label>

      {!parsed.success ? (
        <p className="t-small" role="alert">
          Check the values: the count is 0 to 1000 and the agreement 0 to 1.
        </p>
      ) : null}
      <button
        type="button"
        disabled={!changed || !parsed.success || saving}
        onClick={() => setAsking(true)}
      >
        Save calibration record
      </button>

      <ReasonDialog
        open={asking}
        title="Save the calibration record"
        body="This changes when the Spatial index may be called a professional assessment."
        confirmLabel="Save"
        confirmLoadingLabel="Saving"
        level="C1"
        submitting={saving}
        error={error}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setAsking(false)}
      />
    </section>
  );
}
