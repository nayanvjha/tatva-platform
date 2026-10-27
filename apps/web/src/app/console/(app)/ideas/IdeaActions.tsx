'use client';

import {
  FileTagRemoveResult,
  IdeasExclusionResult,
  type AdminIdeaRow,
  type AdminIdeaTag,
} from '@tatva/contracts';
import { X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import styles from '@/components/admin/console.module.css';
import content from '@/components/admin/content.module.css';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';

/** What an exclusion does and does not do (prompt 07 section 5.2, D-MB6-05). */
export const EXCLUDE_BODY =
  'The photo leaves Ideas and search. It stays on the professional’s profile and in boards that saved it. The professional is told.';
export const INCLUDE_BODY = 'The photo returns to Ideas and search. The professional is told.';

/** "Exclude from Ideas" or "Include in Ideas" for one photo (Operations and Super admin, R). */
export function ExclusionAction({ row, canAct }: { row: AdminIdeaRow; canAct: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const excluding = row.excluded_at === null;
  const label = excluding ? 'Exclude from Ideas' : 'Include in Ideas';

  async function confirm(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      await adminSend(
        excluding ? 'POST' : 'DELETE',
        `/portfolio-images/${row.portfolio_image_id}/ideas-exclusion`,
        {},
        IdeasExclusionResult,
        reason,
      );
      toast(excluding ? 'Photo excluded from Ideas' : 'Photo back in Ideas');
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const off = !canAct || !online;
  return (
    <>
      <button
        type="button"
        className={styles.linkButton}
        aria-label={`${label}: ${row.project_title}`}
        aria-disabled={off || undefined}
        title={canAct ? undefined : 'Requires Ops role'}
        onClick={() => {
          if (off) return;
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </button>
      <ReasonDialog
        open={open}
        title={excluding ? 'Exclude this photo from Ideas?' : 'Include this photo in Ideas?'}
        body={excluding ? EXCLUDE_BODY : INCLUDE_BODY}
        confirmLabel={excluding ? 'Exclude photo' : 'Include photo'}
        confirmLoadingLabel={excluding ? 'Excluding' : 'Including'}
        destructive={excluding}
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

/**
 * The photo's tags, each with a small remove control for Operations (prompt 07 section 5.7,
 * OD-11 default): only tags the professional added or confirmed. The professional is told the
 * tag name, never the staff reason.
 */
export function TagChips({ row, canAct }: { row: AdminIdeaRow; canAct: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [tag, setTag] = useState<AdminIdeaTag | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (row.tags.length === 0) return <>No tags</>;

  async function remove(reason: string) {
    if (!tag) return;
    setSubmitting(true);
    setError(null);
    try {
      await adminSend(
        'DELETE',
        `/file-tags/${row.file_id}/${tag.tag_id}`,
        {},
        FileTagRemoveResult,
        reason,
      );
      toast(`Tag ${tag.name} removed`);
      setTag(null);
      router.refresh();
    } catch (err) {
      setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <ul className={content.tags} aria-label="Tags">
        {row.tags.map((t) => (
          <li key={t.tag_id} className={content.tag}>
            <span>{t.name}</span>
            {canAct ? (
              <button
                type="button"
                className={content.tagRemove}
                aria-label={`Remove tag ${t.name}`}
                aria-disabled={!online || undefined}
                onClick={() => {
                  if (!online) return;
                  setError(null);
                  setTag(t);
                }}
              >
                <X size={14} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <ReasonDialog
        open={tag !== null}
        title={tag ? `Remove the tag ${tag.name}?` : 'Remove this tag?'}
        body="It leaves this photo and the Ideas filters for it. The professional is told which tag was removed."
        confirmLabel="Remove tag"
        confirmLoadingLabel="Removing"
        destructive
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online}
        onConfirm={(reason) => void remove(reason)}
        onClose={() => setTag(null)}
      />
    </>
  );
}
