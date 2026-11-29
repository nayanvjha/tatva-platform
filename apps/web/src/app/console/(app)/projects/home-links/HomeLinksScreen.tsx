'use client';

import { AdminJobHomeLinkList, SpineIntegrity, type AdminJobHomeLink } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import consoleStyles from '@/components/admin/console.module.css';
import styles from '@/components/admin/operations.module.css';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { AdminApiError, adminRead, adminSend, isSignedOut } from '@/lib/admin-client';
import { reasonFor, rememberReason } from '@/lib/verification-session';
import { z } from 'zod';

const REASON_KEY = 'projects:home-links';
const Linked = z.object({ job_id: z.uuid(), home_project_id: z.uuid() }).strict();

export const HOME_LINKS_COPY = {
  eyebrow: 'Projects',
  title: 'Jobs without a project',
  intro:
    'These jobs have no home project yet. Ambiguous: the conversation touches more than one of the homeowner’s projects. No match: nothing shared in it belongs to a project. Link each one by hand after checking with the homeowner.',
  empty: 'Every job is linked to a home project.',
  ambiguous: 'Ambiguous',
  unlinked: 'No match',
  pick: 'Home project',
  link: 'Link',
  linking: 'Linking',
  confirm: 'Link this job to the project',
  confirmBody: (title: string, project: string) =>
    `The job “${title}” will be filed under “${project}”. The link cannot be moved later from here.`,
  linked: (title: string) => `“${title}” is now linked.`,
  failed: 'The list could not be loaded. Try again.',
  linkFailed:
    'That link was refused. The job may already be linked, or the project is not the homeowner’s.',
  integrity: 'Integrity',
  integrityLine: (r: SpineIntegrity) =>
    `${r.jobs.total} jobs: ${r.jobs.linked} linked, ${r.jobs.ambiguous} ambiguous, ${r.jobs.unlinked} with no match, ${r.jobs.erased} erased, ${r.jobs.unexplained} unexplained. ${r.canvases_without_project} canvases and ${r.plans_without_project} plans have no project.`,
} as const;

type Phase =
  | { at: 'reason' }
  | { at: 'loading' }
  | { at: 'ready'; jobs: AdminJobHomeLink[] }
  | { at: 'failed' };

type Loaded =
  { at: 'ready'; jobs: AdminJobHomeLink[]; integrity: SpineIntegrity } | { at: 'failed' };

/** The audited list read and the integrity counts; null when the session ended. */
async function readWaiting(why: string): Promise<Loaded | null> {
  try {
    const [list, counts] = await Promise.all([
      adminRead('/projects/home-links', AdminJobHomeLinkList, { accessReason: why }),
      adminRead('/projects/integrity', SpineIntegrity),
    ]);
    return { at: 'ready', jobs: list.data, integrity: counts };
  } catch (err) {
    if (isSignedOut(err)) return null;
    return { at: 'failed' };
  }
}

/**
 * W0.03 console (ADM-W003-1): the jobs the backfill could not file under a home project, with the
 * homeowner's projects to choose from (candidates first) and a Link action that needs a reason. The
 * list read is audited with the access reason; each link is audited with its own reason. The spine
 * integrity counts sit above the list.
 */
export function HomeLinksScreen() {
  const router = useRouter();
  const [reason, setReason] = useState<string | null>(() => reasonFor(REASON_KEY));
  const [phase, setPhase] = useState<Phase>(() => (reason ? { at: 'loading' } : { at: 'reason' }));
  const [integrity, setIntegrity] = useState<SpineIntegrity | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState<AdminJobHomeLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const apply = useCallback((next: Loaded | null) => {
    if (!next) return;
    if (next.at === 'ready') setIntegrity(next.integrity);
    setPhase(next.at === 'ready' ? { at: 'ready', jobs: next.jobs } : next);
  }, []);
  const load = useCallback(
    async (why: string) => {
      setPhase({ at: 'loading' });
      apply(await readWaiting(why));
    },
    [apply],
  );

  // A reason given in the last 30 minutes is reused: read once, on arrival.
  useEffect(() => {
    if (!reason) return;
    let live = true;
    void readWaiting(reason).then((next) => live && apply(next));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const projectOf = (j: AdminJobHomeLink) =>
    picked[j.job_id] ?? j.candidates[0]?.id ?? j.homeowner_projects[0]?.id ?? '';
  const nameOf = (j: AdminJobHomeLink, id: string) =>
    j.homeowner_projects.find((p) => p.id === id)?.name ?? '';

  const link = async (j: AdminJobHomeLink, why: string) => {
    setBusy(true);
    setError(null);
    try {
      await adminSend(
        'POST',
        `/projects/${j.job_id}/home-project`,
        { home_project_id: projectOf(j) },
        Linked,
        why,
      );
      setConfirming(null);
      setNotice(HOME_LINKS_COPY.linked(j.title));
      if (reason) await load(reason);
    } catch (err) {
      if (isSignedOut(err)) return;
      setError(err instanceof AdminApiError ? HOME_LINKS_COPY.linkFailed : HOME_LINKS_COPY.failed);
    } finally {
      setBusy(false);
    }
  };

  if (phase.at === 'reason' || phase.at === 'loading')
    return (
      <>
        <p className={styles.crumbs}>{HOME_LINKS_COPY.eyebrow}</p>
        <div aria-busy="true" className={styles.stack}>
          <Skeleton lines={6} label="Loading" />
        </div>
        <AccessReasonDialog
          open={phase.at === 'reason'}
          kind="record"
          onConfirm={(why) => {
            rememberReason(REASON_KEY, why);
            setReason(why);
            void load(why);
          }}
          onClose={() => router.back()}
        />
      </>
    );
  if (phase.at === 'failed')
    return (
      <section className={consoleStyles.block} aria-labelledby="home-links-failed">
        <h1 id="home-links-failed" className="t-title-1">
          {HOME_LINKS_COPY.failed}
        </h1>
        <Button variant="secondary" size="sm" onClick={() => reason && void load(reason)}>
          Try again
        </Button>
      </section>
    );

  return (
    <section className={styles.stack} aria-labelledby="home-links-title">
      <p className={styles.crumbs}>{HOME_LINKS_COPY.eyebrow}</p>
      <h1 id="home-links-title" className="t-title-1">
        {HOME_LINKS_COPY.title}
      </h1>
      <p className={consoleStyles.blockBody}>{HOME_LINKS_COPY.intro}</p>
      {integrity ? (
        <p className={consoleStyles.blockBody} data-testid="integrity">
          <strong>{HOME_LINKS_COPY.integrity}.</strong> {HOME_LINKS_COPY.integrityLine(integrity)}
        </p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
      {phase.jobs.length === 0 ? (
        <p className={consoleStyles.blockBody}>{HOME_LINKS_COPY.empty}</p>
      ) : (
        <ul className={styles.stack} data-testid="home-links">
          {phase.jobs.map((j) => {
            const ordered = [
              ...j.candidates,
              ...j.homeowner_projects.filter((p) => !j.candidates.some((c) => c.id === p.id)),
            ];
            return (
              <li key={j.job_id} className={consoleStyles.block}>
                <p>
                  <strong>{j.title}</strong>{' '}
                  <span>
                    {j.state === 'ambiguous' ? HOME_LINKS_COPY.ambiguous : HOME_LINKS_COPY.unlinked}
                  </span>
                </p>
                {ordered.length ? (
                  <label>
                    {HOME_LINKS_COPY.pick}{' '}
                    <select
                      value={projectOf(j)}
                      onChange={(e) =>
                        setPicked((x) => ({ ...x, [j.job_id]: e.currentTarget.value }))
                      }
                    >
                      {ordered.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!projectOf(j)}
                  onClick={() => {
                    setError(null);
                    setConfirming(j);
                  }}
                >
                  {HOME_LINKS_COPY.link}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <ReasonDialog
        open={confirming !== null}
        title={HOME_LINKS_COPY.confirm}
        body={
          confirming
            ? HOME_LINKS_COPY.confirmBody(
                confirming.title,
                nameOf(confirming, projectOf(confirming)),
              )
            : ''
        }
        confirmLabel={HOME_LINKS_COPY.link}
        confirmLoadingLabel={HOME_LINKS_COPY.linking}
        level="C1"
        submitting={busy}
        error={error}
        guide
        onConfirm={(why) => confirming && void link(confirming, why)}
        onClose={() => setConfirming(null)}
      />
    </section>
  );
}
