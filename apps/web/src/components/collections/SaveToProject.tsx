'use client';

import { SaveToProjectResult, SpineProjectList, type SpineProject } from '@tatva/contracts';
import { buttonClass } from '@tatva/ui-web';
import { useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from './collections.module.css';

/**
 * G-10 task 10: save a design into a project (the picker lists the projects the member can edit).
 * Boards stay as they are (the Save button beside this one). Signed out, it opens sign-in and
 * returns here; nothing is stored before sign-in. The same design saved twice says it is already
 * there.
 */
export function SaveToProject({ itemId, title }: { itemId: string; title: string }) {
  const [projects, setProjects] = useState<SpineProject[] | null>(null);
  const [state, setState] = useState<'idle' | 'picking' | 'saving' | 'failed'>('idle');
  const [done, setDone] = useState<{ name: string; again: boolean; id: string } | null>(null);
  const signIn = () =>
    window.location.assign(
      `/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
    );

  const open = async () => {
    setState('picking');
    const r = await memberFetch('/me/projects', SpineProjectList);
    if (r.status === 401) return signIn();
    if (!r.ok) return setState('failed');
    setProjects(
      r.data.data.filter((p) => !p.invite_id && (p.role === 'owner' || p.role === 'editor')),
    );
  };

  const save = async (p: SpineProject) => {
    setState('saving');
    const r = await memberFetch(
      `/collections/items/${itemId}/save-to-project`,
      SaveToProjectResult,
      {
        method: 'POST',
        body: { project_id: p.id },
        headers: { 'Idempotency-Key': crypto.randomUUID() },
      },
    );
    if (r.status === 401) return signIn();
    if (!r.ok) return setState('failed');
    setDone({ name: p.name, again: r.data.already_present, id: p.id });
    setState('idle');
  };

  if (done)
    return (
      <p role="status" className={styles.credit}>
        {done.again ? `${title} is already in ${done.name}.` : `Saved to ${done.name}.`}{' '}
        <a href={`/projects/${done.id}`}>Open project</a>
      </p>
    );
  if (state === 'idle' || state === 'failed')
    return (
      <>
        <button
          type="button"
          className={buttonClass('secondary', 'md')}
          onClick={() => void open()}
        >
          Save to project
        </button>
        {state === 'failed' ? <span role="alert">That did not work. Try again.</span> : null}
      </>
    );
  if (!projects)
    return (
      <span role="status" className={styles.credit}>
        Loading your projects
      </span>
    );
  return (
    <fieldset className={styles.field} data-testid="project-picker">
      <legend>Save {title} to</legend>
      {projects.length === 0 ? (
        <p className={styles.credit}>
          You have no project to save into yet. <a href="/projects">Go to Projects</a>
        </p>
      ) : (
        projects.map((p) => (
          <button
            key={p.id}
            type="button"
            className={buttonClass('tertiary', 'md')}
            disabled={state === 'saving'}
            onClick={() => void save(p)}
          >
            {p.name}
          </button>
        ))
      )}
      <button
        type="button"
        className={buttonClass('tertiary', 'md')}
        onClick={() => setState('idle')}
      >
        Cancel
      </button>
    </fieldset>
  );
}
