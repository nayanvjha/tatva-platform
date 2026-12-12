'use client';

/*
 * Screen 1 "Workspace home" in 02-SCREEN-SPECS.md: the member's AI Redesign projects
 * (`GET /workspace/projects`) as cards with the latest thumbnail, title and edited date, "New
 * design", the sample rooms, rename and delete (with a confirm; hidden while a run is active), and
 * "Show more" for the next page. A guest sees the guest card and the samples instead (D-ARD-14).
 */

import type { WorkspaceProjectSummary } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { signInHref } from '@/components/sharing/return-path';
import { buttonClass } from '@/components/ui/button-class';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { fileSrc } from '@/components/wall-studio/paths';
import { HomeDashboard } from './HomeDashboard';
import { SampleRooms } from './PhotoIntake';
import { WORKSPACE_PATH, workspacePath } from './paths';
import { deleteProject, listProjects, updateProject } from './workspace-client';
import { t } from './workspace-copy';
import { errorLine, shortDate } from './workspace-model';
import styles from './workspace.module.css';

const NEW_PATH = `${WORKSPACE_PATH}?new=1`;

function Header({ guest }: { guest: boolean }) {
  const online = useOnline();
  return (
    <header className={styles.homeHeader}>
      <div>
        <h1 className="t-display">{t('ws.home.title')}</h1>
        <p className={styles.lede}>{t('ws.home.subtitle')}</p>
      </div>
      {online || guest ? (
        <Link className={buttonClass('primary')} href={NEW_PATH}>
          {t('ws.home.new')}
        </Link>
      ) : (
        <div>
          <Button disabled>{t('ws.home.new')}</Button>
          <p className={styles.meta}>{t('ws.gen.disabled_offline')}</p>
        </div>
      )}
    </header>
  );
}

function Samples() {
  return (
    <section className={styles.dialogFields} aria-labelledby="ws-samples">
      <h2 id="ws-samples" className="t-title-3">
        {t('ws.home.samples_title')}
      </h2>
      <p className={styles.lede}>{t('ws.home.samples_body')}</p>
      <SampleRooms asLinks heading={false} />
    </section>
  );
}

export function GuestHome() {
  return (
    <div className={styles.home} data-tatva-theme="workspace">
      <Header guest />
      <section className={styles.panel} aria-labelledby="ws-guest">
        <h2 id="ws-guest" className="t-title-3">
          {t('ws.home.guest_title')}
        </h2>
        <p className={styles.lede}>{t('ws.home.guest_body')}</p>
        <p>
          <Link className={buttonClass('secondary')} href={signInHref(WORKSPACE_PATH)}>
            {t('ws.home.guest_signin')}
          </Link>
        </p>
      </section>
      <Samples />
    </div>
  );
}

type Load =
  | { k: 'loading' }
  | { k: 'failed' }
  | { k: 'ready'; items: WorkspaceProjectSummary[]; next: string | null };

export function WorkspaceHome({
  idea = null,
  start = null,
  dashboard = false,
}: {
  idea?: ReactNode;
  /** AI3-14: "Start a design" (the Studio layout), above the idea starts. */
  start?: ReactNode;
  /**
   * AHS-P05.10: the Tatva AI dashboard rows (plans, 3D, pictures and "Waiting for you"), only
   * where the page found `editor_3d` on.
   */
  dashboard?: boolean;
} = {}) {
  const toast = useToast();
  const online = useOnline();
  const [load, setLoad] = useState<Load>({ k: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);
  const [doomed, setDoomed] = useState<WorkspaceProjectSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    void listProjects(null, { signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      setLoad(r.ok ? { k: 'ready', items: r.data.items, next: r.data.next } : { k: 'failed' });
    });
    return () => ctrl.abort();
  }, [attempt]);

  const showMore = useCallback(async () => {
    if (load.k !== 'ready' || !load.next) return;
    setMore(true);
    const r = await listProjects(load.next);
    setMore(false);
    if (r.ok) setLoad({ k: 'ready', items: [...load.items, ...r.data.items], next: r.data.next });
  }, [load]);

  async function remove() {
    if (!doomed) return;
    setDeleting(true);
    setDeleteError(null);
    const r = await deleteProject(doomed.id);
    setDeleting(false);
    if (!r.ok) return setDeleteError(errorLine(r));
    setLoad((l) =>
      l.k === 'ready' ? { ...l, items: l.items.filter((i) => i.id !== doomed.id) } : l,
    );
    setDoomed(null);
    toast(t('ws.home.deleted'));
  }

  const rename = (id: string, title: string) =>
    setLoad((l) =>
      l.k === 'ready'
        ? { ...l, items: l.items.map((i) => (i.id === id ? { ...i, title } : i)) }
        : l,
    );

  return (
    <div className={styles.home} data-tatva-theme="workspace">
      <Header guest={false} />
      {!online ? <Banner tone="neutral" title={t('ws.state.offline')} /> : null}
      {dashboard ? (
        <HomeDashboard
          pictures={load.k === 'ready' ? load.items : load.k === 'failed' ? [] : null}
        />
      ) : null}
      {start}
      {idea}
      <section className={styles.dialogFields} aria-labelledby="ws-recent">
        <h2 id="ws-recent" className="t-title-3">
          {t('ws.home.recent')}
        </h2>
        {load.k === 'loading' ? (
          <ul className={styles.cards} aria-label={t('ws.home.recent')}>
            {[0, 1, 2].map((i) => (
              <li key={i}>
                <Skeleton variant="card" />
              </li>
            ))}
          </ul>
        ) : load.k === 'failed' ? (
          <Banner
            tone="danger"
            title={t('ws.home.load_error')}
            action={
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLoad({ k: 'loading' });
                    setAttempt((a) => a + 1);
                  }}
                >
                  {t('ws.state.refresh_resume')}
                </Button>
              </div>
            }
          />
        ) : load.items.length === 0 ? (
          <div className={styles.panel} data-state="empty">
            <p className="t-title-3">{t('ws.home.empty_title')}</p>
            <p className={styles.lede}>{t('ws.home.empty_body')}</p>
          </div>
        ) : (
          <ul className={styles.cards}>
            {load.items.map((p) => (
              <ProjectCard
                key={p.id}
                p={p}
                readOnly={!online}
                onDelete={() => {
                  setDeleteError(null);
                  setDoomed(p);
                }}
                onRenamed={rename}
              />
            ))}
          </ul>
        )}
        {load.k === 'ready' && load.next ? (
          <div>
            <Button variant="secondary" loading={more} onClick={() => void showMore()}>
              {t('ws.home.more')}
            </Button>
          </div>
        ) : null}
      </section>
      <Samples />
      <Dialog
        open={doomed !== null}
        destructive
        title={t('ws.home.delete_title')}
        body={t('ws.home.delete_body')}
        confirmLabel={t('ws.home.delete_yes')}
        submitting={deleting}
        error={deleteError}
        onConfirm={() => void remove()}
        onClose={() => setDoomed(null)}
      />
    </div>
  );
}

function ProjectCard({
  p,
  readOnly,
  onDelete,
  onRenamed,
}: {
  p: WorkspaceProjectSummary;
  readOnly: boolean;
  onDelete: () => void;
  onRenamed: (id: string, title: string) => void;
}) {
  const id = useId();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(p.title);
  const [error, setError] = useState<string | null>(null);
  const edited =
    p.last_opened_at && p.last_opened_at > p.updated_at ? p.last_opened_at : p.updated_at;
  return (
    <li className={styles.card} data-project={p.id}>
      <Link className={styles.cardLink} href={workspacePath(p.id)} aria-describedby={`${id}-meta`}>
        {p.thumbnail_file_id ? (
          // A private image through the API (cookie, signed redirect); never next/image.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.cardImage}
            src={fileSrc(p.thumbnail_file_id, 'thumb')}
            alt={t('ws.home.thumb_alt', { name: p.title })}
          />
        ) : (
          <span className={styles.cardPlaceholder} aria-hidden="true">
            <Icon name="image" px={28} />
          </span>
        )}
        <span className={styles.cardTitle}>{p.title}</span>
      </Link>
      <p id={`${id}-meta`} className={styles.meta}>
        {p.active_run ? t('ws.home.running') : t('ws.home.edited', { date: shortDate(edited) })}
      </p>
      {renaming ? (
        <form
          className={styles.dialogFields}
          onSubmit={(e) => {
            e.preventDefault();
            const next = title.trim();
            if (!next || next.length > 80) return;
            void updateProject(p.id, { title: next }).then((r) => {
              if (!r.ok) return setError(errorLine(r));
              onRenamed(p.id, r.data.title);
              setRenaming(false);
            });
          }}
        >
          <label htmlFor={`${id}-title`} className={styles.meta}>
            {t('ws.shell.title_label')}
          </label>
          <input
            id={`${id}-title`}
            className={styles.input}
            value={title}
            maxLength={80}
            onChange={(e) => setTitle(e.target.value)}
          />
          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}
          <div className={styles.cardActions}>
            <button type="submit" className={styles.linkButton}>
              {t('ws.home.rename')}
            </button>
          </div>
        </form>
      ) : (
        <div className={styles.cardActions}>
          <button
            type="button"
            className={styles.linkButton}
            disabled={readOnly}
            aria-label={`${t('ws.home.rename')}: ${p.title}`}
            onClick={() => setRenaming(true)}
          >
            {t('ws.home.rename')}
          </button>
          {!p.active_run ? (
            <button
              type="button"
              className={styles.linkButton}
              disabled={readOnly}
              aria-label={`${t('ws.home.delete')}: ${p.title}`}
              onClick={onDelete}
            >
              {t('ws.home.delete')}
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}
