'use client';

import { HomeProjectDetail, HomeProjectList, type HomeProjectSummary } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch, type MemberResult } from '@/lib/member-api';
import styles from '../studio.module.css';
import { SharedWithMe } from '../share/SharedWithMe';
import { ProjectTeamPanel } from '../../sharing/ProjectTeamPanel';
import { TEAM_COPY } from '../../sharing/share-copy';
import { readMember, type MemberState } from './member-client';

export const PROJECTS_COPY = {
  title: 'Your home projects',
  new: 'New project',
  name_label: 'Project name',
  create: 'Create project',
  creating: 'Creating project',
  empty: 'You have no home projects yet. Start one to keep your designs in your account.',
  show_archived: 'Show archived',
  plans: (n: number) => (n === 1 ? '1 design' : `${n} designs`),
  updated: 'Updated',
  rename: 'Rename',
  save_name: 'Save name',
  duplicate: 'Duplicate',
  duplicating: 'Copying project',
  archive: 'Archive',
  restore: 'Restore',
  delete: 'Delete',
  delete_confirm: (name: string, n: number) =>
    `Delete "${name}" and its ${n === 1 ? '1 design' : `${n} designs`}? You cannot undo this here.`,
  yes_delete: 'Delete project',
  cancel: 'Cancel',
  open: 'Open',
  archived_badge: 'Archived',
  limit: (n: number) =>
    `You have ${n} home projects, the most allowed for now. Archive or delete one to start another.`,
  archived: 'This project is archived. Restore it to make changes.',
  gone: 'This project was deleted.',
  failed: 'Something went wrong. Try again.',
  network: 'We could not reach Tatva. Check your connection and try again.',
  signed_out: 'Sign in to see the designs saved to your account.',
  sign_in: 'Sign in',
  continue: 'Continue on this device',
  studio: 'Back to Plan Studio',
  loading: 'Loading your projects',
} as const;

const date = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function problem(r: Extract<MemberResult<unknown>, { ok: false }>): string {
  if (r.status === 0) return PROJECTS_COPY.network;
  if (r.code === 'DESIGN_LIMIT_REACHED') return PROJECTS_COPY.limit(Number(r.details.limit ?? 20));
  if (r.code === 'PROJECT_ARCHIVED') return PROJECTS_COPY.archived;
  if (r.status === 404) return PROJECTS_COPY.gone;
  return PROJECTS_COPY.failed;
}

/**
 * DS-009 (BF-081): the home projects dashboard, with each project's designs listed in its card.
 * Create, rename, duplicate, archive or restore, and delete with a confirmation naming the project
 * and its number of designs. "Open" opens a design in the editor from the account (DS-010).
 */
export function ProjectsPage() {
  const [member, setMember] = useState<MemberState>({ kind: 'loading' });
  const [items, setItems] = useState<HomeProjectSummary[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState<Record<string, HomeProjectDetail>>({});
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<HomeProjectSummary | null>(null);
  // EC-018 (EC-J-01, EC-J-06): the project whose people and checklist are open.
  const [team, setTeam] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await memberFetch(`/home-projects?archived=${archived}`, HomeProjectList);
    if (r.ok) setItems(r.data.items);
    else setError(problem(r));
  }, [archived]);

  useEffect(() => {
    void readMember().then((m) => {
      setMember(m);
      if (m.kind === 'signed_in') void load();
    });
  }, [load]);

  const act = async (label: string, fn: () => Promise<MemberResult<unknown>>) => {
    setBusy(label);
    setError(null);
    const r = await fn();
    setBusy(null);
    if (!r.ok) setError(problem(r));
    else await load();
    return r.ok;
  };

  const details = async (id: string) => {
    const r = await memberFetch(`/home-projects/${id}`, HomeProjectDetail);
    if (r.ok) setOpen((o) => ({ ...o, [id]: r.data }));
    else setError(problem(r));
  };

  if (member.kind === 'loading')
    return (
      <main className={styles.accountPage}>
        <p className={styles.muted}>{PROJECTS_COPY.loading}</p>
      </main>
    );
  if (member.kind !== 'signed_in')
    return (
      <main className={styles.accountPage}>
        <h1 className={styles.display}>{PROJECTS_COPY.title}</h1>
        <p>{PROJECTS_COPY.signed_out}</p>
        <div className={styles.row}>
          <a
            className={`${styles.btn} ${styles.btnPrimary}`}
            href="/studio/plan/sign-in?next=/studio/plan/projects"
          >
            {PROJECTS_COPY.sign_in}
          </a>
          <a className={styles.btn} href="/studio/plan">
            {PROJECTS_COPY.continue}
          </a>
        </div>
      </main>
    );

  return (
    <main className={styles.accountPage} data-testid="projects-page">
      <h1 className={styles.display}>{PROJECTS_COPY.title}</h1>
      <p>
        <a href="/studio/plan">{PROJECTS_COPY.studio}</a>
      </p>
      <form
        className={styles.row}
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void act(PROJECTS_COPY.creating, () =>
            memberFetch('/home-projects', HomeProjectDetail, {
              method: 'POST',
              body: { name: name.trim() },
            }),
          ).then((ok) => {
            if (ok) setName('');
          });
        }}
      >
        <label className={styles.srOnly} htmlFor="tatva-project-name">
          {PROJECTS_COPY.name_label}
        </label>
        <input
          id="tatva-project-name"
          className={styles.input}
          maxLength={80}
          placeholder={PROJECTS_COPY.name_label}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="submit"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={!name.trim() || busy !== null}
        >
          {PROJECTS_COPY.new}
        </button>
      </form>
      <label className={styles.moveRow}>
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        {PROJECTS_COPY.show_archived}
      </label>
      {busy ? (
        <p className={styles.muted} role="status">
          {busy}
        </p>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {items && items.length === 0 ? <p className={styles.muted}>{PROJECTS_COPY.empty}</p> : null}
      <ul className={styles.projectCards}>
        {(items ?? []).map((p) => (
          <li key={p.id} className={styles.projectCard}>
            {renaming?.id === p.id ? (
              <form
                className={styles.row}
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(PROJECTS_COPY.save_name, () =>
                    memberFetch(`/home-projects/${p.id}`, HomeProjectDetail, {
                      method: 'PATCH',
                      body: { name: renaming.name.trim() },
                    }),
                  ).then((ok) => {
                    if (ok) setRenaming(null);
                  });
                }}
              >
                <label className={styles.srOnly} htmlFor={`rename-${p.id}`}>
                  {PROJECTS_COPY.name_label}
                </label>
                <input
                  id={`rename-${p.id}`}
                  className={styles.input}
                  maxLength={80}
                  value={renaming.name}
                  onChange={(e) => setRenaming({ id: p.id, name: e.target.value })}
                />
                <button type="submit" className={styles.btn} disabled={!renaming.name.trim()}>
                  {PROJECTS_COPY.save_name}
                </button>
                <button type="button" className={styles.btnGhost} onClick={() => setRenaming(null)}>
                  {PROJECTS_COPY.cancel}
                </button>
              </form>
            ) : (
              <h2 className={styles.cardTitle}>
                {p.name}{' '}
                {p.archived ? (
                  <span className={styles.badge}>{PROJECTS_COPY.archived_badge}</span>
                ) : null}
              </h2>
            )}
            <span className={styles.muted}>
              {PROJECTS_COPY.plans(p.plan_count)}. {PROJECTS_COPY.updated} {date(p.updated_at)}
            </span>
            {open[p.id] ? (
              <ul className={styles.list}>
                {open[p.id]!.plans.map((plan) => (
                  <li key={plan.id} className={styles.versionRow}>
                    <span>
                      {plan.title}, {date(plan.updated_at)}
                    </span>
                    <a className={styles.btn} href={`/studio/plan?plan=${plan.id}`}>
                      {PROJECTS_COPY.open}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <button type="button" className={styles.btnGhost} onClick={() => void details(p.id)}>
                {PROJECTS_COPY.plans(p.plan_count)}
              </button>
            )}
            <div className={styles.row}>
              {p.archived ? null : (
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => setRenaming({ id: p.id, name: p.name })}
                >
                  {PROJECTS_COPY.rename}
                </button>
              )}
              <button
                type="button"
                className={styles.btn}
                onClick={() =>
                  void act(PROJECTS_COPY.duplicating, () =>
                    memberFetch(`/home-projects/${p.id}/duplicate`, HomeProjectDetail, {
                      method: 'POST',
                      body: {},
                    }),
                  )
                }
              >
                {PROJECTS_COPY.duplicate}
              </button>
              <button
                type="button"
                className={styles.btn}
                onClick={() =>
                  void act(p.archived ? PROJECTS_COPY.restore : PROJECTS_COPY.archive, () =>
                    memberFetch(
                      `/home-projects/${p.id}/${p.archived ? 'restore' : 'archive'}`,
                      HomeProjectDetail,
                      {
                        method: 'POST',
                      },
                    ),
                  )
                }
              >
                {p.archived ? PROJECTS_COPY.restore : PROJECTS_COPY.archive}
              </button>
              <button type="button" className={styles.btn} onClick={() => setDeleting(p)}>
                {PROJECTS_COPY.delete}
              </button>
              <button
                type="button"
                className={styles.btn}
                aria-expanded={team === p.id}
                onClick={() => setTeam(team === p.id ? null : p.id)}
              >
                {team === p.id ? TEAM_COPY.close : TEAM_COPY.open}
              </button>
            </div>
            {team === p.id ? <ProjectTeamPanel projectId={p.id} archived={p.archived} /> : null}
            {deleting?.id === p.id ? (
              <div className={styles.column} role="alertdialog" aria-label={PROJECTS_COPY.delete}>
                <p>{PROJECTS_COPY.delete_confirm(p.name, p.plan_count)}</p>
                <div className={styles.row}>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnPrimary}`}
                    onClick={() =>
                      void act(PROJECTS_COPY.delete, () =>
                        memberFetch(`/home-projects/${p.id}`, null, { method: 'DELETE' }),
                      ).then(() => setDeleting(null))
                    }
                  >
                    {PROJECTS_COPY.yes_delete}
                  </button>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => setDeleting(null)}
                  >
                    {PROJECTS_COPY.cancel}
                  </button>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {/* BF-140 (DS-059 item 10): plans other people shared with this member. */}
      <SharedWithMe />
    </main>
  );
}
