'use client';

import { AdminProjectRecord } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import consoleStyles from '@/components/admin/console.module.css';
import styles from '@/components/admin/operations.module.css';
import { PageState } from '@/components/admin/PageState';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { AdminApiError, adminRead, isSignedOut } from '@/lib/admin-client';
import { defaultVersion, PROJECT_ADMIN_COPY as COPY } from '@/lib/project-record-admin';
import { reasonFor, rememberReason } from '@/lib/verification-session';
import { ProjectRecordView } from './ProjectRecordView';

type Phase =
  | { at: 'reason' }
  | { at: 'loading' }
  | { at: 'ready'; record: AdminProjectRecord }
  | { at: 'failed' }
  | { at: 'gone' };

const reasonKey = (id: string) => `project:${id}`;

/** One audited read (`project.view`); null when the session ended (the console is already leaving). */
async function readProject(id: string, why: string): Promise<Phase | null> {
  try {
    const record = await adminRead(`/projects/${id}`, AdminProjectRecord, { accessReason: why });
    return { at: 'ready', record };
  } catch (err) {
    if (isSignedOut(err)) return null;
    return err instanceof AdminApiError && err.status === 404 ? { at: 'gone' } : { at: 'failed' };
  }
}

/**
 * ADM-PR-01 (PR1.4, layout PROPOSED). As the person record: nothing is read until the access reason is
 * given over a skeleton; Cancel goes back. The reason is reused for 30 minutes on this project and every
 * read is audited with it. The page only reads.
 */
export function ProjectRecordScreen({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [reason, setReason] = useState<string | null>(() => reasonFor(reasonKey(projectId)));
  const [phase, setPhase] = useState<Phase>(() => (reason ? { at: 'loading' } : { at: 'reason' }));
  const [version, setVersion] = useState<number | null>(null);

  const load = useCallback(
    async (why: string) => {
      setPhase({ at: 'loading' });
      const next = await readProject(projectId, why);
      if (!next) return;
      setPhase(next);
      if (next.at === 'ready') setVersion(defaultVersion(next.record));
    },
    [projectId],
  );

  // A reason given in the last 30 minutes is reused: read once, on arrival.
  useEffect(() => {
    if (!reason) return;
    let live = true;
    void readProject(projectId, reason).then((next) => {
      if (!live || !next) return;
      setPhase(next);
      if (next.at === 'ready') setVersion(defaultVersion(next.record));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (phase.at === 'reason' || phase.at === 'loading') {
    return (
      <>
        <p className={styles.crumbs}>
          {COPY.eyebrow} / {COPY.crumb}
        </p>
        <div aria-busy="true" className={styles.stack}>
          <Skeleton lines={3} label="Waiting for the reason" />
          <Skeleton lines={6} label="Loading" />
        </div>
        <AccessReasonDialog
          open={phase.at === 'reason'}
          kind="record"
          onConfirm={(why) => {
            rememberReason(reasonKey(projectId), why);
            setReason(why);
            void load(why);
          }}
          onClose={() => router.back()}
        />
      </>
    );
  }
  if (phase.at === 'gone') {
    return (
      <PageState
        eyebrow={COPY.eyebrow}
        title={COPY.gone}
        action={{ href: '/reports', label: 'Back to Reports' }}
        code="NOT_FOUND"
      >
        {COPY.goneLine}
      </PageState>
    );
  }
  if (phase.at === 'failed') {
    return (
      <section className={consoleStyles.block} aria-labelledby="project-failed">
        <h1 id="project-failed" className="t-title-1">
          {COPY.loadFailed}
        </h1>
        <p className={consoleStyles.blockBody}>{COPY.loadFailedLine}</p>
        <Button variant="secondary" size="sm" onClick={() => reason && void load(reason)}>
          Try again
        </Button>
      </section>
    );
  }
  return (
    <ProjectRecordView
      record={phase.record}
      version={version}
      onVersion={setVersion}
      reason={reason}
    />
  );
}
