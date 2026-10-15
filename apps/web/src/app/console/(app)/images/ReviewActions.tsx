'use client';

import { AdminFileLink, ModerationDecisionResult, type AdminReviewItem } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import styles from '@/components/admin/taxonomy.module.css';
import { Button } from '@/components/ui/Button';
import { adminSend, writeMessage } from '@/lib/admin-client';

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

/** View, Approve and Remove for one waiting image. Decisions need a reason and are audited. */
export function ReviewActions({ item, canDecide }: { item: AdminReviewItem; canDecide: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<'approve' | 'remove' | null>(null);
  const [link, setLink] = useState<AdminFileLink | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function open(next: 'approve' | 'remove') {
    setError(null);
    setViewError(null);
    setMode(next);
    const signed = await signedLink(item.file_id);
    if (signed) setLink(signed);
    else setViewError('The image could not be loaded. Close and try again.');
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
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(writeMessage(err, 'This image'));
    } finally {
      setSubmitting(false);
    }
  }

  const title = mode === 'remove' ? 'Remove this image' : 'Approve this image';
  return (
    <span className={styles.actions}>
      <Button
        size="sm"
        disabled={!canDecide}
        title={canDecide ? undefined : 'Requires the ops role.'}
        onClick={() => void open('approve')}
      >
        Review
      </Button>
      <ReasonDialog
        open={mode !== null}
        title={title}
        body={
          mode === 'remove'
            ? 'The image stays private and the person is asked for another.'
            : 'The image can then appear on the profile and in the portfolio.'
        }
        confirmLabel={mode === 'remove' ? 'Remove image' : 'Approve image'}
        destructive={mode === 'remove'}
        level="R"
        submitting={submitting}
        error={error ?? viewError}
        confirmDisabled={!link}
        onConfirm={(reason) => void decide(reason)}
        onClose={() => {
          setMode(null);
          setLink(null);
        }}
      >
        {link ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, not a static asset
          <img
            src={link.url}
            alt="The uploaded image under review"
            width={link.width ?? undefined}
            height={link.height ?? undefined}
            className={styles.reviewImage}
          />
        ) : null}
        <span className={styles.actions}>
          <Button
            variant="tertiary"
            size="sm"
            onClick={() => setMode(mode === 'remove' ? 'approve' : 'remove')}
          >
            {mode === 'remove' ? 'Approve instead' : 'Remove instead'}
          </Button>
        </span>
      </ReasonDialog>
    </span>
  );
}
