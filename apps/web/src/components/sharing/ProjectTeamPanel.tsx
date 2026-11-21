'use client';

import {
  HomeProjectPeople,
  HomeProjectSteps,
  type HomeProjectPerson,
  type HomeProjectStep,
} from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch, type MemberResult } from '@/lib/member-api';
import studio from '../plan-studio/studio.module.css';
import { TEAM_COPY as C } from './share-copy';
import styles from './sharing.module.css';

const day = (isoDate: string) =>
  new Date(isoDate.length === 10 ? `${isoDate}T00:00:00` : isoDate).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

function problem(r: Extract<MemberResult<unknown>, { ok: false }>): string {
  if (r.code === 'PROJECT_ARCHIVED') return C.archived;
  if (r.code === 'BLOCKED_TEXT') return C.blocked;
  if (r.code === 'DESIGN_LIMIT_REACHED') return C.limit;
  if (r.code === 'VALIDATION_FAILED') return C.bad_who;
  return C.failed;
}

function personName(p: HomeProjectPerson): string {
  if (p.is_me) return p.first_name ? `${p.first_name} (${C.you})` : C.you;
  if (p.first_name) return p.first_name;
  if (p.phone_last4) return C.number_ending(p.phone_last4);
  return C.someone;
}

/**
 * EC-018 (spec EC-J-01, EC-J-06, 12.11 rule 1; D-EC-1807, D-EC-1808): who is on a home project and
 * what they can do, and the project's checklist. Ownership is explicit: the owner is listed first,
 * then everyone invited to one of its plans with their role in plain words. The checklist shows
 * only the dates the owner typed; ticking a step records who and when.
 */
export function ProjectTeamPanel({
  projectId,
  archived,
}: {
  projectId: string;
  archived: boolean;
}) {
  const [people, setPeople] = useState<HomeProjectPerson[] | null>(null);
  const [steps, setSteps] = useState<HomeProjectStep[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [who, setWho] = useState('');
  const [due, setDue] = useState('');

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      memberFetch(`/home-projects/${projectId}/people`, HomeProjectPeople),
      memberFetch(`/home-projects/${projectId}/steps`, HomeProjectSteps),
    ]);
    return { p, s };
  }, [projectId]);

  const apply = useCallback(({ p, s }: Awaited<ReturnType<typeof load>>) => {
    if (p.ok) setPeople(p.data.people);
    if (s.ok) setSteps(s.data.items);
    if (!p.ok || !s.ok) setError(C.failed);
  }, []);

  useEffect(() => {
    let live = true;
    void load().then((r) => {
      if (live) apply(r);
    });
    return () => {
      live = false;
    };
  }, [load, apply]);

  const write = async (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) => {
    setBusy(true);
    setError(null);
    const r = await memberFetch(path, method === 'DELETE' ? null : HomeProjectSteps, {
      method,
      body,
    });
    setBusy(false);
    if (!r.ok) {
      setError(problem(r));
      return false;
    }
    if (r.data) setSteps(r.data.items);
    else apply(await load());
    return true;
  };

  if (!people || !steps)
    return (
      <div className={styles.panel}>
        {error ? (
          <p className={studio.error} role="alert">
            {error}
          </p>
        ) : (
          <p className={studio.muted} role="status">
            {C.loading}
          </p>
        )}
      </div>
    );

  return (
    <div className={styles.panel} data-testid="project-team">
      <section aria-label={C.people}>
        <h3 className={studio.h3}>{C.people}</h3>
        <ul className={styles.people}>
          {people.map((p, i) => (
            <li key={`${p.role}-${i}`} className={styles.person}>
              <span>
                <strong>{personName(p)}</strong>
                {p.plans.length > 0 ? (
                  <span className={studio.muted}> {C.on_plans(p.plans.map((x) => x.title))}</span>
                ) : null}
              </span>
              <span className={studio.badge}>
                {C.role[p.role]}
                {p.status === 'invited' ? `, ${C.invited}` : ''}
              </span>
            </li>
          ))}
        </ul>
        <p className={studio.caption}>{C.people_help}</p>
      </section>

      <section aria-label={C.checklist}>
        <h3 className={studio.h3}>{C.checklist}</h3>
        {steps.length === 0 ? <p className={studio.muted}>{C.checklist_empty}</p> : null}
        <ul className={styles.steps}>
          {steps.map((s) => (
            <li key={s.id} className={styles.step}>
              <span>
                <span className={s.done ? styles.stepDone : undefined}>{s.title}</span>
                {s.who ? <span className={studio.muted}>, {s.who}</span> : null}
                {s.due_on ? <span className={studio.muted}>. {C.due(day(s.due_on))}</span> : null}
                {s.done && s.done_at ? (
                  <span className={studio.caption}>
                    {' '}
                    {C.done_by(s.done_by_first_name, day(s.done_at))}
                  </span>
                ) : null}
              </span>
              {archived ? null : (
                <span className={studio.row}>
                  <button
                    type="button"
                    className={studio.btn}
                    disabled={busy}
                    onClick={() =>
                      void write(`/home-projects/${projectId}/steps/${s.id}`, 'PATCH', {
                        done: !s.done,
                      })
                    }
                  >
                    {s.done ? C.undo : C.done}
                  </button>
                  <button
                    type="button"
                    className={studio.btnGhost}
                    disabled={busy}
                    onClick={() =>
                      void write(`/home-projects/${projectId}/steps/${s.id}`, 'DELETE')
                    }
                  >
                    {C.remove}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
        {archived ? (
          <p className={studio.muted}>{C.archived}</p>
        ) : (
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              if (!title.trim()) return;
              void write(`/home-projects/${projectId}/steps`, 'POST', {
                title: title.trim(),
                who: who.trim() || null,
                due_on: due || null,
              }).then((ok) => {
                if (!ok) return;
                setTitle('');
                setWho('');
                setDue('');
              });
            }}
          >
            <label className={studio.column}>
              <span>{C.step_title}</span>
              <input
                className={studio.input}
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className={studio.column}>
              <span>{C.step_who}</span>
              <input
                className={studio.input}
                maxLength={60}
                value={who}
                onChange={(e) => setWho(e.target.value)}
              />
            </label>
            <label className={studio.column}>
              <span>{C.step_date}</span>
              <input
                className={studio.input}
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className={`${studio.btn} ${studio.btnPrimary}`}
              disabled={!title.trim() || busy}
            >
              {busy ? C.adding : C.add}
            </button>
          </form>
        )}
        <p className={studio.caption}>{C.no_date_note}</p>
        {error ? (
          <p className={studio.error} role="alert">
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}
