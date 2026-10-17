'use client';

import { AdminFileLink, type AdminVerificationCase } from '@tatva/contracts';
import { CircleCheck, CircleX, Clock, MinusCircle, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Banner, StatusPill } from '@/components/ui/Status';
import { Comparison, Eyebrow, Fact, LatePill, Region } from '@/components/verification/Parts';
import { adminRead } from '@/lib/admin-client';
import {
  checksSummary,
  fieldTitle,
  headerLine,
  headerPill,
  mainCategory,
  previousDecisions,
  profileFacts,
  profileStrip,
} from '@/lib/verification-case';
import { STAFF_DOC_TITLE } from '@/components/verification/copy';
import styles from './case.module.css';

type Case = AdminVerificationCase;

/** The header's one pill, then the line ("Architect · Initial · submitted ... · waiting 19 h"). */
export function CaseMeta({ c, now }: { c: Case; now: number }) {
  const pill = headerPill(c);
  return (
    <span className={styles.meta}>
      {pill === 'late' ? <LatePill /> : <CaseStatusPill status={pill} />}
      <span>{headerLine(c, now)}</span>
    </span>
  );
}

export function CaseStatusPill({
  status,
}: {
  status: Exclude<ReturnType<typeof headerPill>, 'late'>;
}) {
  switch (status) {
    case 'pending':
      return <StatusPill tone="info" icon={Clock} label="Pending" />;
    case 'needs_more':
      return <StatusPill tone="warning" icon={RotateCcw} label="Needs more" />;
    case 'verified':
      return <StatusPill tone="success" icon={CircleCheck} label="Verified" />;
    case 'rejected':
      return <StatusPill tone="danger" icon={CircleX} label="Rejected" />;
    case 'withdrawn':
      return <StatusPill tone="neutral" icon={MinusCircle} label="Withdrawn" />;
  }
}

/** A document's pill in Checks: one per row. */
export function DocumentPill({
  status,
}: {
  status: AdminVerificationCase['documents'][number]['status'];
}) {
  switch (status) {
    case 'accepted':
      return <StatusPill tone="success" icon={CircleCheck} label="Accepted" />;
    case 'needs_more':
      return <StatusPill tone="warning" icon={RotateCcw} label="Needs a new copy" />;
    case 'rejected':
      return <StatusPill tone="danger" icon={CircleX} label="Not accepted" />;
    default:
      return <StatusPill tone="info" icon={Clock} label="Pending" />;
  }
}

/**
 * The Profile region (x-region): the re-review comparison first, the facts, "Preview public
 * profile" and "Previous decisions". At 1024 a summary strip with "Show profile details"
 * stands in for it. "Person record" waits for ADM-25 (P14, D-P7-28).
 */
export function ProfileRegion({
  c,
  open,
  onToggle,
  onPreview,
}: {
  c: Case;
  open: boolean;
  onToggle: () => void;
  onPreview: () => void;
}) {
  const decisions = previousDecisions(c);
  return (
    <div className={styles.profile} data-open={open ? 'true' : 'false'}>
      <Region label="Profile">
        <div className={styles.strip}>
          <span className={styles.small}>{profileStrip(c)}</span>
          <Button variant="tertiary" size="sm" aria-expanded={open} onClick={onToggle}>
            {open ? 'Hide profile details' : 'Show profile details'}
          </Button>
        </div>
        <div className={`${styles.full} ${styles.page}`}>
          <h3 className="t-title-3">Profile</h3>
          {c.proposed_change ? (
            <Comparison
              field={fieldTitle(c.proposed_change.field)}
              from={c.proposed_change.from}
              to={c.proposed_change.to}
            />
          ) : null}
          {profileFacts(c).map((f) => (
            <Fact key={f.label} label={f.label}>
              {f.value}
            </Fact>
          ))}
          <div>
            <Button variant="tertiary" size="sm" onClick={onPreview}>
              Preview public profile
            </Button>
          </div>
          <Fact label="Previous decisions">
            {decisions.length ? (
              <ul className={styles.list}>
                {decisions.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            ) : (
              <span className={`${styles.small} ${styles.secondary}`}>No earlier decisions.</span>
            )}
          </Fact>
        </div>
      </Region>
    </div>
  );
}

/** Below 1024 the Checks summary comes first (ADM-24 "Stacked"). */
export function ChecksSummary({ c }: { c: Case }) {
  return (
    <div className={styles.summary}>
      <Region label="Checks summary" title="Checks summary">
        <ul className={styles.list}>
          {c.documents.map((d) => (
            <li key={d.id} className={styles.meta}>
              <span>{STAFF_DOC_TITLE[d.doc_type]}</span>
              <DocumentPill status={d.status} />
            </li>
          ))}
          {checksSummary(c).map((r) => (
            <li key={r.label}>
              <Fact label={r.label}>{r.value}</Fact>
            </li>
          ))}
        </ul>
      </Region>
    </div>
  );
}

/**
 * One private image for the preview, opened through `GET /admin/files/{id}` under the case's
 * access reason (D-P7-29). Nothing shows until the signed link arrives.
 */
function PreviewImage({
  fileId,
  reason,
  className,
  alt,
}: {
  fileId: string;
  reason: string | null;
  className?: string;
  alt: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!reason) return;
    let live = true;
    adminRead(`/files/${fileId}`, AdminFileLink, { accessReason: reason })
      .then((l) => {
        if (live) setSrc(l.url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [fileId, reason]);
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- a short-lived private link, never optimised or cached
    <img className={className} src={src} alt={alt} />
  ) : (
    <span className={className} aria-hidden="true" />
  );
}

/**
 * "Public profile preview" (ADM-24 x-panel): the profile and the published portfolio as the
 * public will see them once verified, read-only, public images only. The Verified mark is not
 * drawn before verification.
 */
export function PreviewContent({ c, reason }: { c: Case; reason: string | null }) {
  const p = c.professional;
  const where = p.localities[0]?.name;
  const eyebrow = [mainCategory(c), where ? `${where}, Gurugram` : null]
    .filter(Boolean)
    .join(' · ');
  const n = c.preview.projects.length;
  return (
    <div className={styles.preview}>
      <Banner
        tone="neutral"
        title="A preview, not a live page. An unverified professional has no public page."
      />
      {c.preview.cover_file_id ? (
        <PreviewImage
          fileId={c.preview.cover_file_id}
          reason={reason}
          className={styles.cover}
          alt="Cover image"
        />
      ) : null}
      <Eyebrow>{eyebrow}</Eyebrow>
      <h3 className="t-title-2">{p.display_name}</h3>
      {p.verification_status === 'verified' ? null : (
        <p className="t-caption t-tertiary">
          The Verified mark is added only when you verify this case.
        </p>
      )}
      {c.preview.headline ? <p className={styles.small}>{c.preview.headline}</p> : null}
      {c.preview.bio ? <p className={styles.small}>{c.preview.bio}</p> : null}
      <Eyebrow>{`Published projects (${n})`}</Eyebrow>
      {n === 0 ? (
        <p className={`${styles.small} ${styles.secondary}`}>No published projects yet.</p>
      ) : (
        <ul className={styles.projects}>
          {c.preview.projects.map((pr) => (
            <li key={pr.id} className={styles.project}>
              {pr.image_file_ids[0] ? (
                <PreviewImage
                  fileId={pr.image_file_ids[0]}
                  reason={reason}
                  className={styles.thumb}
                  alt={pr.title}
                />
              ) : (
                <span className={styles.thumb} aria-hidden="true" />
              )}
              <span>
                <span className={styles.small}>{pr.title}</span>
                <br />
                <span className={`${styles.small} ${styles.secondary}`}>
                  {`${pr.image_file_ids.length} ${pr.image_file_ids.length === 1 ? 'photo' : 'photos'}`}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
