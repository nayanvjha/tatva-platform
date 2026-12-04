'use client';

import {
  AdminFileLink,
  AdminReportCase,
  AdminReportSummary,
  type AdminReportDecisionResult,
  type ReportDecisionAction,
} from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { AuditedNotice, KeyValues, LatePill, Region } from '@/components/admin/Operations';
import { ConversationProjects } from '@/components/admin/ConversationProjects';
import { PageState } from '@/components/admin/PageState';
import styles from '@/components/admin/operations.module.css';
import consoleStyles from '@/components/admin/console.module.css';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner, StatusPill } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { Tag } from '@/components/verification/Parts';
import { AdminApiError, adminRead, adminSend, isSignedOut } from '@/lib/admin-client';
import { longDate, timeOfDay } from '@/lib/admin-list';
import {
  CASE_COPY,
  CODE_WORD,
  REASON_WORD,
  ROLE_WORD,
  TARGET_WORD,
  waitText,
} from '@/lib/moderation';
import { dateTime, personName, rolesText, STATUS_WORD } from '@/lib/operations';
import { reasonFor, rememberReason } from '@/lib/verification-session';
import panel from '../reports.module.css';
import { DecisionPanel } from './DecisionPanel';

type Phase =
  | { at: 'reason' }
  | { at: 'loading' }
  | { at: 'ready'; record: AdminReportCase; readAt: number }
  | { at: 'gone' }
  | { at: 'failed' };

const keyFor = (id: string) => `report:${id}`;

async function readCase(id: string, why: string): Promise<Phase | null> {
  try {
    const record = await adminRead(`/reports/${id}`, AdminReportCase, { accessReason: why });
    return { at: 'ready', record, readAt: Date.now() };
  } catch (err) {
    if (isSignedOut(err)) return null;
    return err instanceof AdminApiError && err.status === 404 ? { at: 'gone' } : { at: 'failed' };
  }
}

/**
 * ADM-26 Report case (tatva-admin-moderation.html). The access reason comes first, over a
 * skeleton with nothing private behind it; Cancel returns to the queue. The read is audited
 * before anything returns; an open report is then taken ("In review") by the staff member. The
 * reported item in context on the left, the decision on the right. "Skip to decision" is the
 * first tab stop; Esc returns to the queue when no dialog is open (PROPOSED).
 */
export function ReportCase({
  reportId,
  role,
  staffId,
  message,
}: {
  reportId: string;
  role: 'ops' | 'support' | 'super_admin';
  staffId: string;
  /** From the queue row: a message report asks "Why are you opening this conversation?". */
  message: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [reason, setReason] = useState<string | null>(() => reasonFor(keyFor(reportId)));
  const [phase, setPhase] = useState<Phase>(() => (reason ? { at: 'loading' } : { at: 'reason' }));
  const [conflict, setConflict] = useState<string | null>(null);
  const [next, setNext] = useState<string | null | undefined>(undefined);

  const load = useCallback(
    async (why: string) => {
      const p = await readCase(reportId, why);
      if (!p) return;
      setPhase(p);
      // Opening an open report takes it (mod sheet "Loading after the reason").
      if (
        p.at === 'ready' &&
        p.record.report.status === 'open' &&
        !p.record.report.assigned_staff
      ) {
        adminSend(
          'PATCH',
          `/reports/${reportId}`,
          { status: 'in_review', assigned_staff_id: staffId },
          AdminReportSummary,
          'Opened the case',
        )
          .then((s) =>
            setPhase((cur) =>
              cur.at === 'ready'
                ? {
                    at: 'ready',
                    readAt: cur.readAt,
                    record: {
                      ...cur.record,
                      report: {
                        ...cur.record.report,
                        status: s.status,
                        assigned_staff: s.assigned_staff,
                      },
                    },
                  }
                : cur,
            ),
          )
          .catch(() => undefined);
      }
    },
    [reportId, staffId],
  );

  useEffect(() => {
    if (!reason) return;
    let live = true;
    void readCase(reportId, reason).then((p) => {
      if (live && p) setPhase(p);
    });
    return () => {
      live = false;
    };
    // Only on arrival with a remembered reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc returns to the queue when no dialog is open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select')) return;
      router.push('/reports');
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [router]);

  const crumbs = (
    <p className={styles.crumbs}>
      Waiting on us / <Link href="/reports">Reports</Link>
    </p>
  );

  if (phase.at === 'reason' || phase.at === 'loading') {
    return (
      <>
        {crumbs}
        <div aria-busy="true" className={panel.case}>
          <div className={panel.ctx}>
            <Region
              title="Reported item"
              body={<Skeleton lines={4} label="Waiting for the reason" />}
            />
            <Region title="Reporter note" body={<Skeleton lines={2} label="Loading" />} />
          </div>
          <div className={panel.decide}>
            <Region title="Decision" body={<Skeleton lines={4} label="Loading" />} />
          </div>
        </div>
        <AccessReasonDialog
          open={phase.at === 'reason'}
          kind={message ? 'report_message' : 'report'}
          onConfirm={(why) => {
            rememberReason(keyFor(reportId), why);
            setReason(why);
            setPhase({ at: 'loading' });
            void load(why);
          }}
          onClose={() => router.push('/reports')}
        />
      </>
    );
  }
  if (phase.at === 'gone') {
    return (
      <>
        {crumbs}
        <PageState
          eyebrow="Waiting on us"
          title={CASE_COPY.notFound}
          action={{ href: '/reports', label: 'Back to queue' }}
          code="NOT_FOUND"
        >
          {CASE_COPY.notFoundLine}
        </PageState>
      </>
    );
  }
  if (phase.at === 'failed') {
    return (
      <>
        {crumbs}
        <section className={consoleStyles.block} aria-labelledby="case-failed">
          <h1 id="case-failed" className="t-title-1">
            {"We couldn't load this report."}
          </h1>
          <p className={consoleStyles.blockBody}>Nothing was changed. Try again.</p>
          <Button variant="secondary" size="sm" onClick={() => reason && void load(reason)}>
            Try again
          </Button>
        </section>
      </>
    );
  }

  const c = phase.record;
  const r = c.report;
  const decided = r.status === 'actioned' || r.status === 'dismissed';
  // Waiting as of the read (a render must not read the clock).
  const age = Math.max(0, Math.floor((phase.readAt - Date.parse(r.created_at)) / 1000));
  const subject = c.subject;
  const subjectName = subject ? personName(subject.name) : null;
  const meta = [
    TARGET_WORD[c.target.type],
    `reported ${dateTime(r.created_at)}`,
    decided && r.decided_at
      ? `decided ${timeOfDay(r.decided_at)}${r.decided_by ? ` by ${r.decided_by.name}` : ''}`
      : `waiting ${waitText(age)}`,
    ...(!decided && r.assigned_staff ? [`in review: ${r.assigned_staff.name}`] : []),
  ].join(' · ');

  const decidedNow = (result: AdminReportDecisionResult, action: ReportDecisionAction) => {
    toast('Report closed. The reporter has been told the outcome.');
    if (action !== 'dismiss' && subjectName) toast(`${subjectName} has been notified.`);
    setNext(result.next_report_id);
    if (reason) void load(reason);
  };

  return (
    <>
      <a className="skip-link" href="#decision">
        Skip to decision
      </a>
      <div className={styles.recordHead}>
        <div className={styles.recordTitle}>
          {crumbs}
          <h1 className="t-title-1">Report: {REASON_WORD[r.reason].toLowerCase()}</h1>
          <div className={styles.inline}>
            {r.status === 'actioned' ? (
              <StatusPill tone="success" icon="status-success" label="Actioned" />
            ) : r.status === 'dismissed' ? (
              <StatusPill tone="neutral" icon="status-cancelled" label="Dismissed" />
            ) : age > 24 * 3600 ? (
              <LatePill />
            ) : (
              <StatusPill tone="info" icon="show" label="In review" />
            )}
            {subject?.status === 'suspended' ? <Tag>Account suspended</Tag> : null}
            {r.auto_hidden_at && !decided ? <Tag>Hidden pending review</Tag> : null}
            <span className={styles.small}>{meta}</span>
          </div>
        </div>
        {subject && subject.status !== 'deleted' ? (
          <ButtonLink
            href={`/people/${subject.user_id}`}
            variant="tertiary"
            size="sm"
            disabled={!online}
          >
            Open subject
          </ButtonLink>
        ) : null}
      </div>
      <div className={styles.stack} style={{ marginTop: 'var(--tv-space-16)' }}>
        {conflict ? (
          <Banner
            tone="warning"
            title={conflict}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setConflict(null);
                  if (reason) void load(reason);
                }}
              >
                Reload
              </Button>
            }
          />
        ) : null}
        {subject?.status === 'suspended' && !decided ? (
          <Banner tone="info" title={CASE_COPY.suspended} />
        ) : null}
      </div>
      <div className={panel.case}>
        <div className={panel.ctx}>
          <ReportedItem record={c} subjectName={subjectName} reason={reason ?? ''} />
          <Region title="Reporter note">
            <p className={styles.caption}>
              Reported by a {c.reporter.role ? ROLE_WORD[c.reporter.role].toLowerCase() : 'member'}
            </p>
            {r.note ? (
              <p className={panel.quote}>{r.note}</p>
            ) : (
              <p className={styles.small}>{CASE_COPY.noNote}</p>
            )}
            <p className={styles.caption}>{CASE_COPY.reporterHidden}</p>
          </Region>
          {c.other_reports_on_target.length > 0 ? (
            <Region title="Other reports on this item">
              <p className={styles.small}>
                {c.other_reports_on_target.length} other report
                {c.other_reports_on_target.length === 1 ? '' : 's'} on the same item, decided with
                this one.
              </p>
              <ul className={styles.list}>
                {c.other_reports_on_target.map((o) => (
                  <li key={o.id}>
                    {REASON_WORD[o.reason]} · {longDate(o.created_at)}
                  </li>
                ))}
              </ul>
            </Region>
          ) : null}
          <History record={c} />
        </div>
        <div className={panel.decide}>
          <DecisionPanel
            key={r.status}
            record={c}
            role={role}
            onDecided={decidedNow}
            onConflict={(line) => {
              setConflict(line);
              if (reason) void load(reason);
            }}
            onRestored={() => {
              toast('Content restored.');
              if (reason) void load(reason);
            }}
          />
          {decided ? (
            next ? (
              <ButtonLink href={`/reports/${next}`} full>
                Next report
              </ButtonLink>
            ) : (
              <ButtonLink href="/reports" variant={next === null ? 'primary' : 'secondary'} full>
                Back to queue
              </ButtonLink>
            )
          ) : null}
        </div>
      </div>
      <p className={styles.caption} style={{ marginTop: 'var(--tv-space-24)' }}>
        Keys: Esc returns to the queue when no dialog is open. &ldquo;Skip to decision&rdquo; is
        first in the tab order.
      </p>
    </>
  );
}

function History({ record: c }: { record: AdminReportCase }) {
  const h = c.subject_history;
  if (!c.subject || h.prior_actions.length === 0) {
    return (
      <Region title="History">
        <p className={styles.small}>No earlier reports or actions for this person.</p>
      </Region>
    );
  }
  const n = h.prior_actions.length;
  return (
    <Region title="History">
      <p className={styles.small}>
        {n} earlier action{n === 1 ? '' : 's'} on this person, {h.copyright_strikes} upheld
        copyright.
      </p>
      <p className={styles.caption}>{CASE_COPY.historyCaption}</p>
      <ul className={styles.list}>
        {h.prior_actions.map((p) => (
          <li key={`${p.action}-${p.created_at}`}>
            {p.action.charAt(0).toUpperCase() + p.action.slice(1)} ·{' '}
            {CODE_WORD[p.reason_code] ?? p.reason_code} · {longDate(p.created_at)}
          </li>
        ))}
      </ul>
    </Region>
  );
}

/** One image opened in place on the dark ground, through the audited file read. */
function InPlaceImage({
  fileId,
  reason,
  label,
}: {
  fileId: string;
  reason: string;
  label: string;
}) {
  const [link, setLink] = useState<AdminFileLink | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    adminRead(`/files/${fileId}`, AdminFileLink, { accessReason: reason })
      .then((l) => live && setLink(l))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [fileId, reason]);
  return (
    <figure className={panel.viewer}>
      {link ? (
        // eslint-disable-next-line @next/next/no-img-element -- a 5-minute signed link
        <img src={link.url} alt={label} />
      ) : failed ? (
        <span className={styles.small}>{"We couldn't open this image. Try again."}</span>
      ) : (
        <Skeleton variant="image" label="Opening the image" />
      )}
    </figure>
  );
}

function PhotoGrid({ ids, reason }: { ids: string[]; reason: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <>
      <ul className={panel.photos} aria-label={`Photos, ${ids.length}`}>
        {ids.map((id, i) => (
          <li key={id}>
            <button type="button" onClick={() => setOpenId(id)}>
              Photo {i + 1} of {ids.length}
            </button>
          </li>
        ))}
      </ul>
      {openId ? (
        <>
          <InPlaceImage
            fileId={openId}
            reason={reason}
            label={`Photo ${ids.indexOf(openId) + 1} of ${ids.length}`}
          />
          <AuditedNotice>{CASE_COPY.imageRead}</AuditedNotice>
        </>
      ) : (
        <p className={styles.caption}>
          Selecting a photo opens it in place. Each open is recorded.
        </p>
      )}
    </>
  );
}

function ReportedItem({
  record: c,
  subjectName,
  reason,
}: {
  record: AdminReportCase;
  subjectName: string | null;
  reason: string;
}) {
  const t = c.target;
  const subjectLink =
    c.subject && c.subject.status !== 'deleted' ? (
      <Link href={`/people/${c.subject.user_id}`}>{subjectName}</Link>
    ) : (
      (subjectName ?? 'Former member')
    );
  if (t.type === 'message') {
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'Message in a conversation'],
            ['Reported person', subjectLink],
          ]}
        />
        <AuditedNotice>{CASE_COPY.read}</AuditedNotice>
        <ul className={panel.transcript} aria-label="Messages around the reported message">
          {t.excerpt.map((m) => (
            <li key={m.id} data-reported={m.is_reported || undefined}>
              <span className={styles.caption}>
                {ROLE_WORD[m.sender_role]} · {timeOfDay(m.sent_at)}
                {m.is_reported ? (
                  <>
                    {' '}
                    <Tag>Reported</Tag>
                    <span className="visually-hidden">reported message</span>
                  </>
                ) : null}
                {m.hidden ? (
                  <>
                    {' '}
                    <Tag>Hidden</Tag>
                  </>
                ) : null}
              </span>
              <span>{m.body ?? 'This message is no longer available.'}</span>
            </li>
          ))}
        </ul>
        <p className={styles.caption}>{CASE_COPY.excerpt}</p>
        <ConversationProjects conversationId={t.conversation_id} reason={reason} />
      </Region>
    );
  }
  if (t.type === 'portfolio_project') {
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'Portfolio project'],
            ['Belongs to', subjectLink],
            ['Title', t.title ?? 'Untitled'],
            ['Status', `${t.status.replace(/_/g, ' ')} · ${t.image_file_ids.length} photos`],
          ]}
        />
        <PhotoGrid ids={t.image_file_ids} reason={reason} />
      </Region>
    );
  }
  if (t.type === 'portfolio_image') {
    return (
      <Region title="Reported item">
        {c.report.auto_hidden_at &&
        c.report.status !== 'actioned' &&
        c.report.status !== 'dismissed' ? (
          <Banner
            tone="warning"
            title={`Hidden pending review. ${c.other_reports_on_target.length + 1} people reported this.`}
          />
        ) : null}
        <KeyValues
          rows={[
            ['Type', 'Portfolio photo'],
            ['Belongs to', subjectLink],
            ['Status', t.status.replace(/_/g, ' ')],
          ]}
        />
        <InPlaceImage fileId={t.file_id} reason={reason} label="Reported photo" />
        <AuditedNotice>
          {CASE_COPY.imageRead} The content of a reported image is never described in text.
        </AuditedNotice>
      </Region>
    );
  }
  if (t.type === 'user') {
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'User'],
            ['Name', t.name ? subjectLink : 'Former member'],
            ['Role', rolesText(t.roles) || 'None'],
            ['Account status', STATUS_WORD[t.status]],
          ]}
        />
        <p className={styles.caption}>
          A user report carries the profile summary only. No conversations, no consultation context.
        </p>
      </Region>
    );
  }
  if (t.type === 'board') {
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'Board'],
            ['Owner', subjectLink],
            ['Title', t.title ?? 'Untitled'],
            ['Items', String(t.item_count)],
          ]}
        />
        {t.preview_file_ids.length > 0 ? (
          <PhotoGrid ids={t.preview_file_ids} reason={reason} />
        ) : null}
      </Region>
    );
  }
  if (t.type === 'library_design') {
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'Library design'],
            ['Title', t.title],
            ['Source', t.source_name ?? 'Unknown source'],
            ['Status', t.status.replace(/_/g, ' ')],
          ]}
        />
        {t.file_id ? (
          <InPlaceImage fileId={t.file_id} reason={reason} label="Reported design" />
        ) : null}
        <p className={styles.caption}>
          A library design has no member author. A takedown follows Removal requests.
        </p>
      </Region>
    );
  }
  if (t.type === 'project') {
    // W4.01: a job reported from the phone. Its record opens read only, with its own access reason.
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'Job'],
            ['Title', t.title],
            ['Status', t.status.replace(/_/g, ' ')],
            [
              'Record',
              <Link key="record" href={`/projects/${t.project_id}`}>
                Open the job record
              </Link>,
            ],
          ]}
        />
      </Region>
    );
  }
  if (t.type === 'plan_comment') {
    // BF-140 / DS-060: a comment on a shared plan. Staff decisions on it are DS-066.
    return (
      <Region title="Reported item">
        <KeyValues
          rows={[
            ['Type', 'Plan comment'],
            [
              'State',
              t.removed ? 'Removed by its author' : t.held ? 'Held after reports' : 'Visible',
            ],
          ]}
        />
        <p className={styles.caption}>{t.body ?? 'The comment has no text.'}</p>
      </Region>
    );
  }
  const provenance = Object.entries(t.provenance)
    .filter(([, v]) => v !== null && typeof v !== 'object')
    .map(([k, v]) => [k.replace(/_/g, ' '), String(v)] as [string, string]);
  return (
    <Region title="Reported item">
      <KeyValues
        rows={[
          ['Type', `Tatva AI output: ${t.capability.replace(/_/g, ' ')}`],
          ['Made for', c.subject ? subjectLink : 'The person who reported it'],
          ...provenance,
        ]}
      />
      <AuditedNotice>{CASE_COPY.aiRead}</AuditedNotice>
      <p className={styles.caption}>
        Tatva AI outputs are concepts, never Ideas and never portfolio work.
      </p>
    </Region>
  );
}
