'use client';

/*
 * G-12 gap: "Add to a home project" on a new Studio design (behind `studio_workspace_v2`). The
 * list is `GET /me/projects` (newest activity first, archived left out), kept to the projects the
 * member can add to (owner or editor, invitation accepted), most recently active first. "None" is
 * the default (a pick shares the room photo with the project), and adds it nowhere. While the list has not loaded, or cannot load (the
 * project spine is off), nothing is shown and nothing is sent.
 */

import type { CreateWorkspaceProject, SpineProject } from '@tatva/contracts';
import { useId } from 'react';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

/** The value of the "None" choice. */
export const NO_HOME_PROJECT = '';

/** Projects the member may add a design to, in the list's own order (newest activity first). */
export function pickableProjects(list: readonly SpineProject[]): SpineProject[] {
  return list.filter((p) => !p.invite_id && (p.role === 'owner' || p.role === 'editor'));
}

/** The suggested project (listed first): the most recently active one the member can add to, else none. */
export function defaultHomeProject(list: readonly SpineProject[]): string | null {
  return pickableProjects(list)[0]?.id ?? null;
}

/** The create body: the field goes only with the Studio switch on and a project chosen. */
export function newProjectBody(
  setId: string,
  studio: boolean,
  homeProjectId: string | null,
): CreateWorkspaceProject {
  return {
    source_photo_set_id: setId,
    ...(studio && homeProjectId ? { home_project_id: homeProjectId } : {}),
  };
}

export function HomeProjectPicker({
  projects,
  value,
  onChange,
  disabled,
}: {
  /** Already kept to `pickableProjects`; null while loading or when the list cannot load. */
  projects: readonly SpineProject[] | null;
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
}) {
  const id = useId();
  if (!projects || projects.length === 0) return null;
  return (
    <div className={styles.fineRow} data-testid="home-project-picker">
      <label htmlFor={id} className={styles.label}>
        {t('ws.home_project.label')}
      </label>
      <select
        id={id}
        className={styles.input}
        value={value ?? NO_HOME_PROJECT}
        disabled={disabled}
        aria-describedby={`${id}-help`}
        onChange={(e) => onChange(e.target.value === NO_HOME_PROJECT ? null : e.target.value)}
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        <option value={NO_HOME_PROJECT}>{t('ws.home_project.none')}</option>
      </select>
      <p id={`${id}-help`} className={styles.help}>
        {t('ws.home_project.help')}
      </p>
    </div>
  );
}
