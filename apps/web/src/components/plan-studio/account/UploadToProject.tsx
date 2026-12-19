'use client';

import {
  HomeProjectDetail,
  HomeProjectList,
  PlanDetail,
  type HomeProjectSummary,
  type PlanScene,
} from '@tatva/contracts';
import { scaleKnown } from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { useEffect, useId, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '../studio.module.css';
import type { AccountLink } from './link';

/**
 * PS-06 (`mvx_plan_upload_in_project`): an uploaded plan, saved into one of the member's home
 * projects. FR-2: until a length is typed the plan says "Not scaled yet" and offers "Set the
 * scale" (PS-02's calibrate tool). FR-3: "Save to my project" picks a project (the most recent by
 * default) or "New project from this plan" and writes an account plan in it, version 1 an import.
 * FR-4: signed out, the plan stays in this browser and the sign-in dialog opens over it.
 * Nothing here sends the file anywhere: the plan's lines go, the picture stays on this device.
 */
export const UPLOAD_PROJECT_COPY = {
  region: 'Save this plan to a project',
  notScaled: 'Not scaled yet. Set the scale to see sizes.',
  scaled: 'Scale set from a length you typed.',
  setScale: 'Set the scale',
  pick: 'Project',
  newProject: 'New project from this plan',
  save: 'Save to my project',
  saving: 'Saving',
  signIn: 'Sign in to save to my project',
  privacy: 'Only people in your project can see this plan.',
  picture: 'The picture of your drawing stays on this device.',
  loading: 'Loading your projects',
  failed: 'Not saved. Check your connection and try again.',
  tryAgain: 'Try again',
  saved: (name: string) => `Saved to ${name}`,
  open: (name: string) => `Open ${name}`,
  projectChip: (name: string) => `Project: ${name}`,
} as const;

/** Set by the project hub's "Upload a plan" (`?project=`), read once as the default choice. */
export const UPLOAD_PROJECT_KEY = 'tatva.plans.upload-project.v1';
const NEW = 'new';

type Fetcher = typeof fetch;

/** True for a plan that came from an uploaded drawing (its origin, or an image under a level). */
export function isUploadedPlan(scene: Pick<PlanScene, 'levels' | 'origin'>): boolean {
  return scene.origin.kind === 'uploaded' || scene.levels.some((l) => Boolean(l.underlay));
}

/** The default choice: the hub's project when it is one of the member's, else the most recent. */
export function defaultProject(
  items: readonly HomeProjectSummary[],
  preferred: string | null,
): string {
  if (preferred && items.some((p) => p.id === preferred)) return preferred;
  const recent = [...items].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  return recent ? recent.id : NEW;
}

function readPreferred(): string | null {
  try {
    return window.sessionStorage.getItem(UPLOAD_PROJECT_KEY);
  } catch {
    return null;
  }
}

/**
 * Writes the plan into the chosen project (or a new one named after the plan). A new project
 * whose plan could not be saved is removed again, so nothing empty is left behind.
 */
export async function saveUploadToProject(
  scene: PlanScene,
  choice: string,
  userId: string,
  fetcher?: Fetcher,
): Promise<{ ok: true; link: AccountLink; name: string } | { ok: false }> {
  let projectId = choice;
  let name = '';
  const made = choice === NEW;
  if (made) {
    const project = await memberFetch(
      '/home-projects',
      HomeProjectDetail,
      { method: 'POST', body: { name: scene.name.slice(0, 80) || 'My home' } },
      fetcher,
    );
    if (!project.ok) return { ok: false };
    projectId = project.data.id;
    name = project.data.name;
  }
  const plan = await memberFetch(
    '/plans',
    PlanDetail,
    {
      method: 'POST',
      body: { scene: { ...scene, reviews: [] }, project_id: projectId, source: 'upload' },
    },
    fetcher,
  );
  if (!plan.ok) {
    if (made) await memberFetch(`/home-projects/${projectId}`, null, { method: 'DELETE' }, fetcher);
    return { ok: false };
  }
  return {
    ok: true,
    name,
    link: {
      moved_to: plan.data.id,
      project_id: projectId,
      version: plan.data.current_version,
      user_id: userId,
      role: 'owner',
    },
  };
}

export function UploadToProject({
  scene,
  userId,
  onSignIn,
  onSetScale,
  onSaved,
  fetcher,
}: {
  scene: PlanScene;
  /** The signed-in member, or null (signed out: the save asks for sign-in first). */
  userId: string | null;
  onSignIn: () => void;
  onSetScale: () => void;
  onSaved: (link: AccountLink, projectName: string) => void;
  fetcher?: Fetcher;
}) {
  const selectId = useId();
  const [projects, setProjects] = useState<HomeProjectSummary[] | null | 'failed'>(null);
  const [choice, setChoice] = useState<string>(NEW);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const scaled = scaleKnown(scene);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    void memberFetch('/home-projects?archived=false', HomeProjectList, {}, fetcher).then((r) => {
      if (!live) return;
      if (!r.ok) return setProjects('failed');
      setProjects(r.data.items);
      setChoice(defaultProject(r.data.items, readPreferred()));
    });
    return () => {
      live = false;
    };
  }, [userId, fetcher]);

  const save = async () => {
    if (!userId) return onSignIn();
    setSaving(true);
    setFailed(false);
    const r = await saveUploadToProject(scene, choice, userId, fetcher);
    setSaving(false);
    if (!r.ok) return setFailed(true);
    try {
      window.sessionStorage.removeItem(UPLOAD_PROJECT_KEY);
    } catch {
      // Nothing to clear without session storage.
    }
    const list = Array.isArray(projects) ? projects : [];
    onSaved(r.link, r.name || list.find((p) => p.id === choice)?.name || scene.name);
  };

  return (
    <section
      className={styles.accountOffer}
      aria-label={UPLOAD_PROJECT_COPY.region}
      data-testid="upload-to-project"
    >
      <p className={styles.accountOfferText} role="status" data-testid="upload-scale-line">
        {scaled ? UPLOAD_PROJECT_COPY.scaled : UPLOAD_PROJECT_COPY.notScaled}
      </p>
      {scaled ? null : (
        <button type="button" className={styles.btn} onClick={onSetScale}>
          <Icon name="measure" size={16} />
          {UPLOAD_PROJECT_COPY.setScale}
        </button>
      )}
      {userId ? (
        projects === null ? (
          <span className={styles.accountOfferText}>{UPLOAD_PROJECT_COPY.loading}</span>
        ) : (
          <span className={styles.accountOfferActions}>
            <label htmlFor={selectId}>{UPLOAD_PROJECT_COPY.pick}</label>
            <select
              id={selectId}
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              data-testid="upload-project-select"
            >
              {(Array.isArray(projects) ? projects : []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value={NEW}>{UPLOAD_PROJECT_COPY.newProject}</option>
            </select>
          </span>
        )
      ) : null}
      <span className={styles.accountOfferActions}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={saving || (Boolean(userId) && projects === null)}
          onClick={() => void save()}
          data-testid="upload-save-to-project"
        >
          {saving
            ? UPLOAD_PROJECT_COPY.saving
            : userId
              ? UPLOAD_PROJECT_COPY.save
              : UPLOAD_PROJECT_COPY.signIn}
        </button>
      </span>
      <span className={styles.accountOfferText}>
        {UPLOAD_PROJECT_COPY.privacy} {UPLOAD_PROJECT_COPY.picture}
      </span>
      {failed ? (
        <p className={styles.notice} role="alert">
          {UPLOAD_PROJECT_COPY.failed}{' '}
          <button type="button" className={styles.btnGhost} onClick={() => void save()}>
            {UPLOAD_PROJECT_COPY.tryAgain}
          </button>
        </p>
      ) : null}
    </section>
  );
}

/** FR-5 (frame not live): "Project: <name>", a link back to the project the plan belongs to. */
export function ProjectLink({
  projectId,
  name: known,
  fetcher,
}: {
  projectId: string;
  name?: string | null;
  fetcher?: Fetcher;
}) {
  const [name, setName] = useState<string | null>(known ?? null);
  useEffect(() => {
    if (known) return;
    let live = true;
    void memberFetch(`/home-projects/${projectId}`, HomeProjectDetail, {}, fetcher).then(
      (r) => live && r.ok && setName(r.data.name),
    );
    return () => {
      live = false;
    };
  }, [projectId, known, fetcher]);
  if (!name) return null;
  return (
    <a
      className={styles.badge}
      href={`/projects/${encodeURIComponent(projectId)}`}
      data-testid="plan-project-link"
    >
      {UPLOAD_PROJECT_COPY.projectChip(name)}
    </a>
  );
}
