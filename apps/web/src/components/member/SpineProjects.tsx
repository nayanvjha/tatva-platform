'use client';

import { ProjectMember, SpineProjectList, type SpineProject } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import { buttonClass, ImageFrame } from '@tatva/ui-web';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { signInFor } from '@/lib/member-shell';
import { activityLabel, coverImageSrc, ROLE_LABEL } from '@/lib/project-spine';
import styles from './spine.module.css';

type State = { kind: 'loading' } | { kind: 'ready'; data: SpineProject[] } | { kind: 'failed' };

/**
 * G-10: `/projects` with the project spine on. The member's own projects and the ones they are on,
 * newest activity first, each with its cover (or the project icon), name and last activity; an open
 * invitation shows Accept and Decline and no project name until accepted.
 */
export function SpineProjects() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    void memberFetch('/me/projects', SpineProjectList).then((r) => {
      if (!live) return;
      if (r.ok) return setState({ kind: 'ready', data: r.data.data });
      if (r.status === 401) return window.location.assign(signInFor('/projects'));
      setState({ kind: 'failed' });
    });
    return () => {
      live = false;
    };
  }, [tick]);

  const answer = async (inviteId: string, accept: boolean) => {
    const r = await memberFetch(
      `/me/project-invites/${inviteId}/${accept ? 'accept' : 'decline'}`,
      ProjectMember,
      {
        method: 'POST',
        body: {},
      },
    );
    if (r.ok) setTick((n) => n + 1);
  };

  if (state.kind === 'loading')
    return (
      <p role="status" className={styles.muted}>
        Loading
      </p>
    );
  if (state.kind === 'failed')
    return (
      <div role="alert" className={styles.page}>
        <p>Something went wrong on our side.</p>
        <button
          type="button"
          className={buttonClass('secondary', 'md')}
          onClick={() => setTick((n) => n + 1)}
        >
          Try again
        </button>
      </div>
    );
  return (
    <section className={styles.page} aria-labelledby="projects-title">
      <div className={styles.head}>
        <h1 id="projects-title" className="t-title-1">
          Projects
        </h1>
      </div>
      {state.data.length === 0 ? (
        <EmptyState icon="project" title="No projects yet" headingLevel={2}>
          Save a design from Collections or start a plan, and it will have a home here.
        </EmptyState>
      ) : (
        <ul className={styles.grid} aria-label="Your projects" data-testid="project-list">
          {state.data.map((p) => (
            <li key={p.id}>
              <article className={styles.card} data-testid="project-card">
                {p.invite_id ? (
                  <>
                    <span className={styles.tile} aria-hidden="true">
                      <Icon name="people" size={32} />
                    </span>
                    <span className={styles.title}>
                      {p.owner_first_name ?? 'Someone'} invited you to a home project
                    </span>
                    <span className={styles.muted}>{ROLE_LABEL[p.role]}</span>
                    <span className={styles.chips}>
                      <button
                        type="button"
                        className={buttonClass('primary', 'md')}
                        onClick={() => void answer(p.invite_id!, true)}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className={buttonClass('secondary', 'md')}
                        onClick={() => void answer(p.invite_id!, false)}
                      >
                        Decline
                      </button>
                    </span>
                  </>
                ) : (
                  <Link href={`/projects/${p.id}`} className={styles.cardLink}>
                    {p.cover_file_id ? (
                      <ImageFrame
                        src={coverImageSrc(p.id, 'display')}
                        srcSet={`${coverImageSrc(p.id, 'thumb')} 640w, ${coverImageSrc(p.id, 'display')} 2048w`}
                        sizes="(min-width: 768px) 33vw, 50vw"
                        alt=""
                        ratio="landscape"
                        missingIcon={<Icon name="project" size={24} />}
                      />
                    ) : (
                      <span className={styles.tile} aria-hidden="true">
                        <Icon name="project" size={32} />
                      </span>
                    )}
                    <span className={styles.title}>{p.name}</span>
                    <span className={styles.muted}>
                      {activityLabel(p.last_activity_at)} · {p.asset_count}{' '}
                      {p.asset_count === 1 ? 'item' : 'items'}
                      {p.role === 'owner' ? '' : ` · ${ROLE_LABEL[p.role]}`}
                    </span>
                  </Link>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
