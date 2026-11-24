'use client';

import { MaintenanceSetting } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { adminSend, isSignedOut } from '@/lib/admin-client';
import { dateTime, TODAY_COPY } from '@/lib/operations';
import { Switch } from '../ui/Switch';
import { useToast } from '../ui/Toast';
import { useOnline } from '../ui/useOnline';
import ui from '@tatva/ui-web/ui/ui.module.css';
import styles from './operations.module.css';
import { ReasonDialog } from './ReasonDialog';

/**
 * The maintenance region at the foot of Today (ADM-02 maintenance, Super admin only; C-5,
 * D-P14-07). The switch never flips on a click: it opens the reason dialog, and moves only once
 * the server has answered. The matrix makes the write C2 (08 row 42), so the dialog asks for 10
 * characters where the sheet drew C1 (D-P14-60). After the change the console re-reads the
 * layout, so the global banner appears or clears at once.
 */
export function MaintenanceControl({ initial }: { initial: MaintenanceSetting }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const describedBy = useId();
  const [setting, setSetting] = useState(initial);
  const [asking, setAsking] = useState<null | 'on' | 'off'>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = setting.enabled;

  async function confirm(reason: string) {
    const next: MaintenanceSetting =
      asking === 'on'
        ? { enabled: true, message_key: null, starts_at: new Date().toISOString(), ends_at: null }
        : { enabled: false, message_key: null, starts_at: null, ends_at: null };
    setSaving(true);
    setError(null);
    try {
      const saved = await adminSend(
        'PUT',
        '/settings/maintenance',
        next,
        MaintenanceSetting,
        reason,
      );
      setSetting(saved);
      setAsking(null);
      toast(saved.enabled ? 'Maintenance mode is on' : 'Maintenance mode is off');
      router.refresh();
    } catch (err) {
      if (!isSignedOut(err)) setError(TODAY_COPY.maintenanceFailed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={styles.region} aria-label="Maintenance mode" id="maintenance">
      <div className={styles.regionHead}>
        <h2>Maintenance mode</h2>
      </div>
      <div className={styles.setRow}>
        <div className={styles.setText}>
          <span className={styles.label}>App maintenance</span>
          <span id={describedBy} className={styles.small}>
            {TODAY_COPY.maintenanceHelp}
          </span>
          {on && setting.starts_at ? (
            <span className={styles.caption}>On since {dateTime(setting.starts_at)}.</span>
          ) : null}
        </div>
        <span className={styles.inline}>
          {saving ? (
            <>
              <span className={ui.spinner} aria-hidden="true" />
              <span className={styles.small}>Saving</span>
            </>
          ) : (
            <span className={styles.small}>{on ? 'On' : 'Off'}</span>
          )}
          <Switch
            checked={on}
            label={`App maintenance, ${on ? 'on' : 'off'}`}
            describedBy={describedBy}
            disabled={saving || !online}
            onRequest={() => {
              setError(null);
              setAsking(on ? 'off' : 'on');
            }}
          />
        </span>
      </div>
      <ReasonDialog
        open={asking === 'on'}
        title={TODAY_COPY.maintenanceOn}
        body={TODAY_COPY.maintenanceOnBody}
        confirmLabel="Turn on maintenance mode"
        confirmLoadingLabel="Turning on"
        level="C2"
        destructive
        submitting={saving}
        error={error}
        onConfirm={(r) => void confirm(r)}
        onClose={() => setAsking(null)}
      />
      <ReasonDialog
        open={asking === 'off'}
        title={TODAY_COPY.maintenanceOff}
        body={TODAY_COPY.maintenanceOffBody}
        confirmLabel="Turn off maintenance mode"
        confirmLoadingLabel="Turning off"
        level="C2"
        submitting={saving}
        error={error}
        onConfirm={(r) => void confirm(r)}
        onClose={() => setAsking(null)}
      />
    </section>
  );
}
