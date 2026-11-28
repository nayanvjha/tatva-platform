'use client';

import { AdminFileLink, ModerationDecisionResult, type AdminReviewItem } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import styles from '@/components/admin/console.module.css';
import taxonomy from '@/components/admin/taxonomy.module.css';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import { ProjectLine } from './columns';

/** The private file read is audited with this reason (08 §4.4.3, `X-Access-Reason`). */
const ACCESS_REASON = 'Image review before the image can be shown';

async function signedLink(fileId: string): Promise<AdminFileLink | null> {
  try {
    const res = await fetch(`/api/v1/admin/files/${fileId}`, {
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'x-access-reason': encodeURIComponent(ACCESS_REASON) },
    });
    if (!res.ok) return null;
    const parsed = AdminFileLink.safeParse(await res.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * "Review" for one waiting image: a dialog with the image and Approve, or Remove instead.
 * Decisions need a reason and are audited; the result is a toast and the row leaves the list.
 * Support sees the control disabled.
 */
export function ReviewActions({ item, canDecide }: { item: AdminReviewItem; canDecide: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [mode, setMode] = useState<'approve' | 'remove' | null>(null);
  const [link, setLink] = useState<AdminFileLink | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function open() {
    setError(null);
    setViewError(null);
    setMode('approve');
    const signed = await signedLink(item.file_id);
    if (signed) setLink(signed);
    else setViewError("We couldn't load the image. Close and try again.");
  }

  async function decide(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      await adminSend(
        'POST',
        `/files/${item.file_id}/moderation`,
        { decision: mode },
        ModerationDecisionResult,
        reason,
      );
      toast(mode === 'remove' ? 'Image removed' : 'Image approved');
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const off = !canDecide || !online;
  return (
    <>
      <button
        type="button"
        className={styles.linkButton}
        aria-label={`Review ${item.purpose === 'cover' ? 'profile image' : item.purpose === 'ai_output' ? 'Tatva AI design image' : 'portfolio photo'} from ${item.owner_name ?? 'no name yet'}`}
        aria-disabled={off || undefined}
        title={canDecide ? undefined : 'Requires Ops role'}
        onClick={() => {
          if (!off) void open();
        }}
      >
        Review
      </button>
      <ReasonDialog
        open={mode !== null}
        title={mode === 'remove' ? 'Remove this image?' : 'Approve this image?'}
        body={
          mode === 'remove'
            ? 'The image stays private and the person is asked for another.'
            : 'The image can then appear on the profile and in the portfolio.'
        }
        confirmLabel={mode === 'remove' ? 'Remove image' : 'Approve image'}
        confirmLoadingLabel={mode === 'remove' ? 'Removing' : 'Approving'}
        destructive={mode === 'remove'}
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : (error ?? viewError)}
        confirmDisabled={!link || !online}
        onConfirm={(reason) => void decide(reason)}
        onClose={() => {
          setMode(null);
          setLink(null);
        }}
      >
        {item.project ? <ProjectLine project={item.project} /> : null}
        {link ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, not a static asset
          <img
            src={link.url}
            alt="The uploaded image under review"
            width={link.width ?? undefined}
            height={link.height ?? undefined}
            className={taxonomy.reviewImage}
          />
        ) : null}
        <span className={styles.actions}>
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => setMode(mode === 'remove' ? 'approve' : 'remove')}
          >
            {mode === 'remove' ? 'Approve instead' : 'Remove instead'}
          </button>
        </span>
      </ReasonDialog>
    </>
  );
}
