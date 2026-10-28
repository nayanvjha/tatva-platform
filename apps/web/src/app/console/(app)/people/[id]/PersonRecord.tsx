'use client';

import { AdminPersonRecord, AdminRevealResult } from '@tatva/contracts';
import { Ban, CircleDashed, Clock, Copy } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  AuditedNotice,
  HistoryPanel,
  KeyValues,
  MiniTable,
  Panel,
} from '@/components/admin/Operations';
import styles from '@/components/admin/operations.module.css';
import { PageState } from '@/components/admin/PageState';
import { RoleLocked } from '@/components/admin/RoleLocked';
import consoleStyles from '@/components/admin/console.module.css';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner, StatusPill } from '@/components/ui/Status';
import { Tabs, tabId, tabPanelId } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import {
  AccessReasonDialog,
  formatRevealed,
  revealProblem,
} from '@/components/verification/AccessReason';
import { Tag } from '@/components/verification/Parts';
import { AdminApiError, adminRead, adminSend, isSignedOut } from '@/lib/admin-client';
import { longDate } from '@/lib/admin-list';
import {
  accountStatusLine,
  dateTime,
  historyLine,
  NOTICE_WORD,
  personName,
  phoneEnding,
  PROJECT_STATUS_WORD,
  projectCounts,
  RECORD_COPY,
  REPORT_REASON_WORD,
  REPORT_STATUS_WORD,
  rolesLine,
  rolesText,
  shortId,
  VERIFICATION_WORD,
} from '@/lib/operations';
import { reasonFor, rememberReason } from '@/lib/verification-session';
import { RecordDialogs, type RecordAction } from './RecordDialogs';

type Tab = 'overview' | 'professional' | 'safety' | 'activity';
type Phase =
  | { at: 'reason' }
  | { at: 'loading' }
  | { at: 'ready'; record: AdminPersonRecord }
  | { at: 'failed' }
  | { at: 'gone' };

const reasonKey = (id: string) => `person:${id}`;

/** One audited read; null when the session ended (the console is already leaving). */
async function readRecord(userId: string, why: string): Promise<Phase | null> {
  try {
    const record = await adminRead(`/users/${userId}`, AdminPersonRecord, { accessReason: why });
    return { at: 'ready', record };
  } catch (err) {
    if (isSignedOut(err)) return null;
    return err instanceof AdminApiError && err.status === 404 ? { at: 'gone' } : { at: 'failed' };
  }
}

/**
 * ADM-25 Person record (tatva-admin-operations.html). Nothing is read until the access reason is
 * given: the dialog sits over a skeleton, Cancel or Esc returns to People with nothing read. The
 * reason is reused for 30 minutes on this record (37.2 PROPOSED) and travels in `X-Access-Reason`
 * with every read. Support sees the record with Suspend, Reinstate and Restore publishing
 * disabled with "Requires Ops role" (D-P14-29) and the case status only.
 */
export function PersonRecord({
  userId,
  role,
}: {
  userId: string;
  role: 'ops' | 'support' | 'super_admin';
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [phase, setPhase] = useState<Phase>(() =>
    reasonFor(reasonKey(userId)) ? { at: 'loading' } : { at: 'reason' },
  );
  const [reason, setReason] = useState<string | null>(() => reasonFor(reasonKey(userId)));
  const [tab, setTab] = useState<Tab>('overview');
  const [action, setAction] = useState<RecordAction | null>(null);
  const [changed, setChanged] = useState(false);

  const load = useCallback(
    async (why: string, quiet = false) => {
      if (!quiet) setPhase({ at: 'loading' });
      const next = await readRecord(userId, why);
      if (!next) return;
      setPhase(next);
      if (next.at === 'ready') setChanged(false);
    },
    [userId],
  );

  // A reason given in the last 30 minutes is reused: read straight away, once, on arrival.
  useEffect(() => {
    if (!reason) return;
    let live = true;
    void readRecord(userId, reason).then((next) => {
      if (live && next) setPhase(next);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const crumbs = (
    <p className={styles.crumbs}>
      Records / <Link href="/people">People</Link>
    </p>
  );

  if (phase.at === 'reason' || phase.at === 'loading') {
    return (
      <>
        <RecordSkeleton />
        <AccessReasonDialog
          open={phase.at === 'reason'}
          kind="record"
          onConfirm={(why) => {
            rememberReason(reasonKey(userId), why);
            setReason(why);
            void load(why);
          }}
          onClose={() => router.push('/people')}
        />
      </>
    );
  }
  if (phase.at === 'gone') {
    return (
      <>
        {crumbs}
        <PageState
          eyebrow="Records"
          title={RECORD_COPY.gone}
          action={{ href: '/people', label: 'Back to People' }}
          code="NOT_FOUND"
        >
          {RECORD_COPY.goneLine}
        </PageState>
      </>
    );
  }
  if (phase.at === 'failed') {
    return (
      <>
        {crumbs}
        <section className={consoleStyles.block} aria-labelledby="record-failed">
          <h1 id="record-failed" className="t-title-1">
            {RECORD_COPY.loadFailed}
          </h1>
          <p className={consoleStyles.blockBody}>{RECORD_COPY.loadFailedLine}</p>
          <Button variant="secondary" size="sm" onClick={() => reason && void load(reason)}>
            Try again
          </Button>
        </section>
      </>
    );
  }

  const r = phase.record;
  const a = r.account;
  const name = personName(a.name);
  const deleted = a.status === 'deleted';
  const suspended = a.status === 'suspended';
  const deleting = a.status === 'deletion_pending';
  const support = role === 'support';
  const tabs: { key: Tab; label: string }[] = deleted
    ? [{ key: 'overview', label: 'Overview' }]
    : [
        { key: 'overview', label: 'Overview' },
        ...(r.professional ? [{ key: 'professional' as const, label: 'Professional' }] : []),
        { key: 'safety', label: 'Safety' },
        { key: 'activity', label: 'Activity' },
      ];
  const current = tabs.some((t) => t.key === tab) ? tab : 'overview';
  const off = !online;
  const noSessions = r.blast_radius.active_sessions === 0;

  const done = (text: string) => {
    setAction(null);
    toast(text);
    if (reason) void load(reason, true);
  };

  const signOut = (
    <Button
      variant="secondary"
      size="sm"
      disabled={off || noSessions || deleting}
      onClick={() => setAction({ kind: 'signout' })}
      aria-describedby={noSessions ? 'no-sessions' : undefined}
    >
      Sign out everywhere
    </Button>
  );
  const accountButton = (describedBy?: string) =>
    suspended ? (
      <Button
        size="sm"
        disabled={off || support}
        aria-describedby={describedBy}
        onClick={() => setAction({ kind: 'reinstate' })}
      >
        Reinstate account
      </Button>
    ) : (
      <Button
        variant="destructive"
        size="sm"
        disabled={off || support || deleting}
        aria-describedby={describedBy}
        onClick={() => setAction({ kind: 'suspend' })}
      >
        Suspend account
      </Button>
    );

  return (
    <>
      <div className={styles.recordHead}>
        <div className={styles.recordTitle}>
          {crumbs}
          <h1 className="t-title-1">{name}</h1>
          <div className={styles.inline}>
            {suspended ? <StatusPill tone="danger" icon={Ban} label="Suspended" /> : null}
            {deleting ? (
              <StatusPill tone="warning" icon={Clock} label="Deletion scheduled" />
            ) : null}
            <span className={styles.small}>
              {deleted ? '' : `${rolesText(a.roles) || 'No role'} · `}account ID {shortId(a.id)}
            </span>
            <button
              type="button"
              className={consoleStyles.linkButton}
              aria-label="Copy account ID"
              onClick={() => {
                void navigator.clipboard?.writeText(a.id).then(() => toast('Account ID copied.'));
              }}
            >
              <Copy size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            </button>
            <span className={styles.small}>joined {longDate(a.created_at)}</span>
            {!deleted && a.phone_masked ? (
              <PhoneReveal userId={userId} masked={a.phone_masked} disabled={off} />
            ) : null}
            {!deleted && r.reports_against.open > 0 ? (
              <button
                type="button"
                className={consoleStyles.linkButton}
                onClick={() => setTab('safety')}
              >
                <Tag>
                  {r.reports_against.open} open report{r.reports_against.open === 1 ? '' : 's'}
                </Tag>
              </button>
            ) : null}
          </div>
          {reason ? <AuditedNotice>{RECORD_COPY.recorded(reason)}</AuditedNotice> : null}
        </div>
        {deleted ? null : (
          <div className={styles.recordActions}>
            {noSessions ? (
              <span className={consoleStyles.ctl}>
                {signOut}
                <span id="no-sessions" className={consoleStyles.roleLine}>
                  {RECORD_COPY.noSessions}
                </span>
              </span>
            ) : (
              signOut
            )}
            {support ? (
              <RoleLocked line={RECORD_COPY.opsOnly}>{(d) => accountButton(d)}</RoleLocked>
            ) : (
              accountButton()
            )}
          </div>
        )}
      </div>

      <div className={styles.stack} style={{ marginTop: 'var(--tv-space-16)' }}>
        {changed ? (
          <Banner
            tone="warning"
            title={RECORD_COPY.changed(suspended ? 'suspended' : 'active')}
            action={
              <Button variant="tertiary" size="sm" onClick={() => reason && void load(reason)}>
                Reload record
              </Button>
            }
          />
        ) : null}
        {suspended ? <Banner tone="danger" title={accountStatusLine(r)} /> : null}
        {deleting && r.deletion ? (
          <Banner
            tone="warning"
            title={RECORD_COPY.deletion(
              longDate(r.deletion.requested_at),
              r.deletion.execute_after
                ? longDate(r.deletion.execute_after)
                : 'the end of the grace period',
            )}
          />
        ) : null}
        {deleted ? (
          <Banner
            tone="neutral"
            icon={CircleDashed}
            title={RECORD_COPY.deleted(a.deleted_at ? longDate(a.deleted_at) : 'an earlier date')}
          />
        ) : null}
      </div>

      <div style={{ marginTop: 'var(--tv-space-24)' }}>
        <Tabs
          label="Record sections"
          tabs={tabs}
          value={current}
          onChange={setTab}
          idPrefix="record"
        />
        <div
          role="tabpanel"
          id={tabPanelId('record', current)}
          aria-labelledby={tabId('record', current)}
          className={styles.tabPanel}
          tabIndex={0}
        >
          {current === 'overview' ? <Overview record={r} /> : null}
          {current === 'professional' ? (
            <ProfessionalTab record={r} support={support} off={off} onAction={setAction} />
          ) : null}
          {current === 'safety' ? <SafetyTab record={r} /> : null}
          {current === 'activity' ? <ActivityTab record={r} /> : null}
        </div>
      </div>

      <RecordDialogs
        record={r}
        action={action}
        onClose={() => setAction(null)}
        onDone={done}
        onChanged={() => setChanged(true)}
      />
    </>
  );
}

function RecordSkeleton() {
  return (
    <div aria-busy="true">
      <p className={styles.crumbs}>Records / People</p>
      <Skeleton lines={2} label="Loading this person" />
      <div className={styles.cols} style={{ marginTop: 'var(--tv-space-24)' }}>
        <Skeleton variant="card" label="Loading" />
        <Skeleton variant="card" label="Loading" />
      </div>
    </div>
  );
}

/**
 * The masked number, "Show phone" behind its own access reason, then the number with "Hide" and
 * the recorded caption. The value lives only in this component: Hide or leaving the page forgets
 * it; it is never put in a URL, a title or storage.
 */
function PhoneReveal({
  userId,
  masked,
  disabled,
}: {
  userId: string;
  masked: string;
  disabled: boolean;
}) {
  const [value, setValue] = useState<string | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function reveal(reason: string) {
    setBusy(true);
    setProblem(null);
    try {
      const res = await adminSend(
        'POST',
        `/users/${userId}/reveal`,
        { field: 'phone' },
        AdminRevealResult,
        undefined,
        { accessReason: reason },
      );
      setValue(res.value);
      setWhy(reason.split(':')[0]!);
      setAsking(false);
    } catch (err) {
      if (!isSignedOut(err)) setProblem(revealProblem(err));
      setAsking(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={styles.inline}>
      {value ? (
        <>
          <span className={styles.small}>
            Phone <span className={styles.phone}>{formatRevealed('phone', value)}</span>
          </span>
          <Button variant="tertiary" size="sm" onClick={() => setValue(null)}>
            Hide
          </Button>
          {why ? <AuditedNotice>{RECORD_COPY.phoneShown(why)}</AuditedNotice> : null}
        </>
      ) : (
        <>
          <span className={styles.small}>Phone {phoneEnding(masked)}</span>
          <Button variant="tertiary" size="sm" disabled={disabled} onClick={() => setAsking(true)}>
            Show phone
          </Button>
        </>
      )}
      {problem ? (
        <span className={consoleStyles.roleLine} role="alert">
          {problem}
        </span>
      ) : null}
      <AccessReasonDialog
        open={asking}
        kind="person_phone"
        submitting={busy}
        onConfirm={(r) => void reveal(r)}
        onClose={() => setAsking(false)}
      />
    </span>
  );
}

function Overview({ record: r }: { record: AdminPersonRecord }) {
  const a = r.account;
  if (a.status === 'deleted') {
    return (
      <div className={styles.cols}>
        <Panel title="Account">
          <KeyValues
            rows={[
              ['Roles', 'Not kept'],
              ['Account status', 'Deleted'],
              ['Deleted on', a.deleted_at ? longDate(a.deleted_at) : ''],
            ]}
          />
        </Panel>
      </div>
    );
  }
  return (
    <div className={styles.cols}>
      <Panel title="Account">
        <KeyValues
          rows={[
            ['Roles', rolesLine(r)],
            ['Joined', longDate(a.created_at)],
            ['Last seen', a.last_seen_at ? dateTime(a.last_seen_at) : 'Not yet'],
            ['Account status', accountStatusLine(r)],
            [
              'Deletion',
              r.deletion && a.status === 'deletion_pending'
                ? `Deletion requested ${longDate(r.deletion.requested_at)}${
                    r.deletion.execute_after ? `, erases ${longDate(r.deletion.execute_after)}` : ''
                  }`
                : 'None',
            ],
          ]}
        />
      </Panel>
      {r.consents.length === 0 ? (
        <Panel title="Consents">
          <p className={styles.inline}>
            <span className={styles.small}>No consent records.</span>
            <Tag>Missing consent record</Tag>
          </p>
        </Panel>
      ) : (
        <Panel title="Consents" table>
          <MiniTable
            caption="Consents"
            columns={[
              {
                key: 'n',
                label: 'Notice',
                render: (c) => NOTICE_WORD[c.notice_kind] ?? c.notice_kind,
              },
              { key: 'v', label: 'Version', render: (c) => c.notice_version },
              { key: 'p', label: 'Purposes', render: (c) => c.purposes.join(', ') },
              {
                key: 'a',
                label: 'Action',
                render: (c) => (c.action === 'given' ? 'Accepted' : 'Withdrawn'),
              },
              { key: 'd', label: 'Date', render: (c) => longDate(c.created_at) },
            ]}
            rows={r.consents}
            rowKey={(c) => `${c.notice_kind}-${c.notice_version}-${c.created_at}`}
          />
        </Panel>
      )}
    </div>
  );
}

function ProfessionalTab({
  record: r,
  support,
  off,
  onAction,
}: {
  record: AdminPersonRecord;
  support: boolean;
  off: boolean;
  onAction: (a: RecordAction) => void;
}) {
  const p = r.professional!;
  const caseId = p.latest_case?.id;
  const paused = p.publishing_suspended_at !== null;
  const restorePublishing = (describedBy?: string) => (
    <Button
      variant="secondary"
      size="sm"
      disabled={off || support}
      aria-describedby={describedBy}
      onClick={() => onAction({ kind: 'publishing' })}
    >
      Restore publishing
    </Button>
  );
  // Hide and Restore are Ops and Super admin routes (D-P14-61): Support sees them disabled.
  const projectAction = (project: AdminPersonRecord['projects'][number]) => {
    const kind = project.moderation_hidden
      ? 'restore'
      : project.status === 'published'
        ? 'hide'
        : null;
    if (!kind) return null;
    return (
      <button
        type="button"
        className={consoleStyles.linkButton}
        aria-disabled={off || support || undefined}
        aria-label={`${kind === 'hide' ? 'Hide' : 'Restore'} ${project.title}`}
        title={support ? RECORD_COPY.opsOnly : undefined}
        onClick={() => {
          if (!off && !support) onAction({ kind, project });
        }}
      >
        {kind === 'hide' ? 'Hide' : 'Restore'}
      </button>
    );
  };
  return (
    <div className={styles.cols}>
      <Panel title="Business and verification">
        <KeyValues
          rows={[
            ['Business name', p.business_name ?? p.display_name ?? ''],
            ['Main category', p.primary_category?.name ?? ''],
            [
              'Verification',
              <span key="v">
                {VERIFICATION_WORD[p.verification_status]}
                {caseId && r.scope === 'full' && p.verification_status !== 'suspended' ? (
                  <>
                    {' · '}
                    <Link href={`/verifications/${caseId}`}>Open latest case</Link>
                  </>
                ) : null}
              </span>,
            ],
            ['Verified on', p.verified_at ? longDate(p.verified_at) : 'Not verified'],
            [
              'Publishing',
              `Upheld copyright reports: ${p.copyright_strikes}.${paused ? ' Publishing is suspended.' : ''}`,
            ],
          ]}
        />
        {p.verification_status === 'suspended' ? (
          <Banner tone="info" title={RECORD_COPY.revoked} live={false} />
        ) : null}
        {paused ? (
          support ? (
            <RoleLocked line={RECORD_COPY.opsOnly}>{(d) => restorePublishing(d)}</RoleLocked>
          ) : (
            <span>{restorePublishing()}</span>
          )
        ) : null}
      </Panel>
      {r.projects.length === 0 ? (
        <Panel title="Portfolio projects">
          <p className={styles.small}>No portfolio projects.</p>
        </Panel>
      ) : (
        <Panel title="Portfolio projects" table>
          <MiniTable
            caption="Portfolio projects"
            columns={[
              { key: 't', label: 'Project', render: (x) => x.title },
              {
                key: 's',
                label: 'Status',
                render: (x) =>
                  x.moderation_hidden ? 'Hidden by staff' : PROJECT_STATUS_WORD[x.status],
              },
              { key: 'n', label: 'Photos', end: true, render: (x) => x.photos },
              {
                key: 'a',
                label: <span className="visually-hidden">Action</span>,
                render: projectAction,
              },
            ]}
            rows={r.projects}
            rowKey={(x) => x.id}
          />
        </Panel>
      )}
    </div>
  );
}

function ReportTable({
  caption,
  tally,
}: {
  caption: string;
  tally: AdminPersonRecord['reports_against'];
}) {
  return (
    <>
      <MiniTable
        caption={caption}
        columns={[
          {
            key: 'r',
            label: 'Reason',
            render: (x) => (
              <Link href={`/reports/${x.id}`}>{REPORT_REASON_WORD[x.reason] ?? x.reason}</Link>
            ),
          },
          { key: 's', label: 'Status', render: (x) => REPORT_STATUS_WORD[x.status] ?? x.status },
          { key: 'd', label: 'Date', end: true, render: (x) => longDate(x.created_at) },
        ]}
        rows={tally.recent}
        rowKey={(x) => x.id}
      />
      {tally.total > tally.recent.length ? (
        <p className={`${styles.caption} ${styles.histFoot}`}>
          The latest {tally.recent.length} of {tally.total}.
        </p>
      ) : null}
    </>
  );
}

function SafetyTab({ record: r }: { record: AdminPersonRecord }) {
  const none = r.reports_against.total === 0 && r.reports_by.total === 0;
  return (
    <div className={styles.cols}>
      {none ? (
        <Panel title="Reports">
          <p className={styles.small}>No reports by or against this person.</p>
        </Panel>
      ) : (
        <div className={styles.stack}>
          <Panel title="Reports against this person" table>
            {r.reports_against.total > 0 ? (
              <ReportTable caption="Reports against this person" tally={r.reports_against} />
            ) : (
              <p className={`${styles.small} ${styles.histFoot}`}>None.</p>
            )}
          </Panel>
          <Panel title="Reports by this person" table>
            {r.reports_by.total > 0 ? (
              <ReportTable caption="Reports by this person" tally={r.reports_by} />
            ) : (
              <p className={`${styles.small} ${styles.histFoot}`}>None.</p>
            )}
          </Panel>
        </div>
      )}
      <HistoryPanel
        title="Moderation history"
        caption={RECORD_COPY.modCaption}
        rows={r.moderation_history.map((m) => ({ line: historyLine(m) }))}
        empty="No moderation actions."
      />
    </div>
  );
}

function ActivityTab({ record: r }: { record: AdminPersonRecord }) {
  const c = r.activity;
  const rows: [string, string][] = [
    ['Conversations', `${c.conversations_open} open, ${c.conversations_closed} closed`],
  ];
  if (r.professional) rows.push(['Portfolio projects', projectCounts(r.projects)]);
  return (
    <div className={styles.cols}>
      <Panel title="Activity">
        <KeyValues rows={rows} />
        <p className={styles.caption}>{RECORD_COPY.activityCaption}</p>
      </Panel>
    </div>
  );
}
