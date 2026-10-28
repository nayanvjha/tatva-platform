'use client';

import { AdminFileLink, ModerationDecisionResult } from '@tatva/contracts';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AuditedNotice, KeyValues } from '@/components/admin/Operations';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { RoleLocked } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { AdminApiError, adminRead, adminSend, isSignedOut } from '@/lib/admin-client';
import { dateTime } from '@/lib/operations';
import { CASE_COPY, waitText, type QueueHeld } from '@/lib/moderation';
import panel from './reports.module.css';

const FAILED = "We couldn't save this change. Nothing was changed. Try again.";

/**
 * The held image panel on ADM-21 (mod sheet 254 to 256): the access reason first over a skeleton
 * (nothing is fetched behind it), then the image through the audited file read, its context, and
 * Release or Remove through the existing image review route (C-3, D-P14-09). Release is Ops and
 * Super admin; Support may remove only (D-P14-51), so Release shows "Requires Ops role".
 */
export function HeldImagePanel({
  item,
  role,
  onClose,
  onDone,
}: {
  item: QueueHeld;
  role: 'ops' | 'support' | 'super_admin';
  onClose: () => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const online = useOnline();
  const [reason, setReason] = useState<string | null>(null);
  const [link, setLink] = useState<AdminFileLink | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<null | 'approve' | 'remove'>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // Non-modal, so the access reason and the confirm dialogs (modal) sit above it; Esc still closes.
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.show();
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]:modal')) onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function open(why: string) {
    setReason(why);
    try {
      setLink(await adminRead(`/files/${item.file_id}`, AdminFileLink, { accessReason: why }));
    } catch (err) {
      if (!isSignedOut(err)) setFailed(true);
    }
  }

  async function decide(decision: 'approve' | 'remove', why: string) {
    setSaving(true);
    setError(null);
    try {
      await adminSend(
        'POST',
        `/files/${item.file_id}/moderation`,
        { decision },
        ModerationDecisionResult,
        why,
      );
      toast(decision === 'approve' ? 'Image released.' : 'Image removed.');
      onDone();
    } catch (err) {
      if (isSignedOut(err)) return;
      if (err instanceof AdminApiError && err.status === 409) {
        setConflict(true);
        setAsking(null);
      } else setError(FAILED);
    } finally {
      setSaving(false);
    }
  }

  const release = (describedBy?: string) => (
    <Button
      size="sm"
      disabled={!online || role === 'support' || !link || conflict}
      aria-describedby={describedBy}
      onClick={() => setAsking('approve')}
    >
      Release
    </Button>
  );

  return (
    <>
      <dialog ref={ref} className={panel.panel} aria-label="Held image review">
        <div className={panel.panelHead}>
          <span className="t-title-3">Held image</span>
          <button type="button" className={panel.close} aria-label="Close" onClick={onClose}>
            <X size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          </button>
        </div>
        <div className={panel.panelBody}>
          {conflict ? (
            <Banner
              tone="warning"
              title="This image was already decided. Reload to see the current state."
            />
          ) : null}
          {link ? (
            <figure className={panel.viewer}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a 5-minute signed link */}
              <img
                src={link.url}
                alt={item.context === 'cover' ? 'Held profile image' : 'Held portfolio photo'}
              />
            </figure>
          ) : failed ? (
            <p className={styles.small}>{"We couldn't open this image. Close and try again."}</p>
          ) : (
            <Skeleton variant="image" label="Waiting for the reason" />
          )}
          {reason ? <AuditedNotice>{CASE_COPY.imageRead}</AuditedNotice> : null}
          <KeyValues
            rows={[
              ['Where it is used', item.context === 'cover' ? 'Profile image' : 'Portfolio photo'],
              ['Held since', `${dateTime(item.held_at)}, held ${waitText(item.age_s)}`],
              ['Reason', 'Held automatically by the image check'],
            ]}
          />
        </div>
        <div className={panel.panelFoot}>
          {role === 'support' ? (
            <RoleLocked line="Requires Ops role">{(d) => release(d)}</RoleLocked>
          ) : (
            release()
          )}
          <Button
            variant="destructive"
            size="sm"
            disabled={!online || !link || conflict}
            onClick={() => setAsking('remove')}
          >
            Remove
          </Button>
        </div>
      </dialog>
      <AccessReasonDialog
        open={reason === null}
        kind="held_image"
        onConfirm={(why) => void open(why)}
        onClose={onClose}
      />
      <ReasonDialog
        open={asking === 'approve'}
        title="Release this image?"
        body="It becomes visible where it is used straight away."
        level="R"
        confirmLabel="Release"
        confirmLoadingLabel="Releasing"
        submitting={saving}
        error={error}
        onConfirm={(why) => void decide('approve', why)}
        onClose={() => setAsking(null)}
      />
      <ReasonDialog
        open={asking === 'remove'}
        title="Remove this image?"
        body="It is removed from where it is used and cannot be shown again."
        level="C1"
        destructive
        confirmLabel="Remove"
        confirmLoadingLabel="Removing"
        submitting={saving}
        error={error}
        onConfirm={(why) => void decide('remove', why)}
        onClose={() => setAsking(null)}
      />
    </>
  );
}
