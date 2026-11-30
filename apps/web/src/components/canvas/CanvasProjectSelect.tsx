'use client';

import { SpineProjectList, type SpineProject } from '@tatva/contracts';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from './canvas.module.css';

/** W0.03: the roles that may file a new canvas under a project (the API checks `edit`). */
const CAN_FILE = new Set<SpineProject['role']>(['owner', 'editor', 'professional']);

/** The projects a member may file a new canvas under (accepted, with an editing role). */
export function canvasProjects(rows: readonly SpineProject[]): SpineProject[] {
  return rows.filter((p) => !p.invite_id && CAN_FILE.has(p.role));
}

/**
 * W0.03: every new canvas belongs to a home project. The picker lists the projects the member can
 * edit, defaults to `current` (the project the member came from) or the most recent one, and has no
 * "no project" choice. With no project yet it says so and links to Projects.
 */
export function useCanvasProjects(current?: string | null) {
  const [projects, setProjects] = useState<SpineProject[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void memberFetch('/me/projects', SpineProjectList).then((r) => {
      if (!live) return;
      const rows = r.ok ? canvasProjects(r.data.data) : [];
      setProjects(rows);
      setChosen(rows.find((p) => p.id === current)?.id ?? rows[0]?.id ?? null);
    });
    return () => {
      live = false;
    };
  }, [current]);
  return { projects, chosen, setChosen };
}

export function CanvasProjectSelect({
  projects,
  chosen,
  onChange,
}: {
  projects: SpineProject[] | null;
  chosen: string | null;
  onChange: (id: string) => void;
}) {
  if (projects === null)
    return (
      <p role="status" className={styles.muted}>
        Loading projects
      </p>
    );
  if (projects.length === 0)
    return (
      <p className={styles.muted} data-testid="canvas-no-project">
        A canvas is filed under a project. <Link href="/projects">Make a project first</Link>.
      </p>
    );
  return (
    <label className={styles.muted}>
      Project{' '}
      <select
        name="home_project_id"
        value={chosen ?? ''}
        onChange={(e) => onChange(e.currentTarget.value)}
        data-testid="canvas-project"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}
