import type { HomeProjectJob, ProjectStatus } from '@tatva/contracts';
import type { IconName } from '@tatva/icons';

/**
 * P0.3 (design parity 006, 007): the home project's mode bar, as data. Each mode names an
 * existing screen; nothing here is a new screen. A mode either renders inside the hub frame
 * (`inline`: the hub swaps its body for that mode's existing component) or opens the existing
 * route for it (`route`). A mode whose screen has nothing to open for this project resolves to
 * null and is not shown (never a placeholder).
 *
 * Adding a mode (Rooms P2.9, Activity P2.4, Brain P2.3) is one entry in `PROJECT_MODES` (plus its
 * key in `ProjectModeKey`, and, for an inline mode, its body in the hub).
 *
 * "3D" is not a mode: it is the Plan viewer's own "3D" tab (`PlanScreens.tsx` renders `PlanIso`
 * under `tab === 'iso'`), so Plan opens it.
 */
export type ProjectModeKey = 'brief' | 'board' | 'plan' | 'estimate' | 'files' | 'execution';

export type ModeTarget = { kind: 'inline' } | { kind: 'route'; href: string };

/** What the hub already knows about the project when it draws the bar. */
export interface ProjectModeContext {
  projectId: string;
  /** The project's plans (`GET /home-projects/:id`), null while unknown. */
  planIds: string[] | null;
  /** The professional jobs linked to the project (`GET /home-projects/:id/jobs`), null while unknown. */
  jobs: HomeProjectJob[] | null;
  /**
   * The board ids saved to the project (project spine assets of kind `board`), null when the
   * spine is off or not loaded: without the spine a board is not tied to a home project.
   */
  boardIds: string[] | null;
  /** `features.project_spine`: the project's files list (HP-02) exists only with it on. */
  spine: boolean;
}

export interface ProjectMode {
  key: ProjectModeKey;
  label: string;
  /** The supporting line in the More sheet (007). */
  sub: (ctx: ProjectModeContext) => string;
  icon: IconName;
  /** In the bar itself, or in the More sheet. */
  placement: 'bar' | 'more';
  target: (ctx: ProjectModeContext) => ModeTarget | null;
}

export const MODE_COPY = {
  barLabel: 'Project modes',
  more: 'More',
  planSub: 'The plan and its 3D view',
  boardSub: 'Saved ideas for this project',
  briefSub: 'What the home needs',
  estimateSub: (name: string | null) => (name ? `From ${name}` : 'From your professional'),
  filesSub: 'Uploads, designs and photos',
  executionSub: 'The stages you agreed, with dates and photos',
} as const;

const STATUS_RANK: Record<ProjectStatus, number> = {
  active: 0,
  handover: 1,
  proposed: 2,
  closed: 3,
  cancelled: 4,
};

/** The job the Estimate mode opens: the live one first, then the most recently changed. */
export function primaryJob(
  jobs: HomeProjectJob[] | null,
  needAccepted = false,
): HomeProjectJob | null {
  const list = (jobs ?? []).filter((j) => !needAccepted || j.accepted_estimate_version !== null);
  if (list.length === 0) return null;
  return [...list].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.updated_at.localeCompare(a.updated_at),
  )[0]!;
}

const enc = encodeURIComponent;

export const PROJECT_MODES: readonly ProjectMode[] = [
  {
    key: 'board',
    label: 'Board',
    icon: 'dashboard',
    placement: 'bar',
    sub: () => MODE_COPY.boardSub,
    target: (c) => {
      if (!c.boardIds || c.boardIds.length === 0) return null;
      return {
        kind: 'route',
        href: c.boardIds.length === 1 ? `/boards/${enc(c.boardIds[0]!)}` : '/boards',
      };
    },
  },
  {
    key: 'brief',
    label: 'Brief',
    icon: 'document',
    placement: 'bar',
    sub: () => MODE_COPY.briefSub,
    target: () => ({ kind: 'inline' }),
  },
  {
    key: 'plan',
    label: 'Plan',
    icon: 'plan-view',
    placement: 'bar',
    sub: () => MODE_COPY.planSub,
    // One plan opens its viewer; none or several open "Your home plans", grouped by project, with
    // its own empty state.
    target: (c) => ({
      kind: 'route',
      href: c.planIds?.length === 1 ? `/plans/${enc(c.planIds[0]!)}` : '/plans',
    }),
  },
  {
    key: 'estimate',
    label: 'Estimate',
    icon: 'estimate',
    placement: 'more',
    sub: (c) => MODE_COPY.estimateSub(primaryJob(c.jobs)?.professional_name ?? null),
    target: (c) => {
      const j = primaryJob(c.jobs);
      return j ? { kind: 'route', href: `/record/${enc(j.id)}` } : null;
    },
  },
  {
    key: 'files',
    label: 'Files',
    icon: 'library',
    placement: 'more',
    sub: () => MODE_COPY.filesSub,
    target: (c) => (c.spine ? { kind: 'route', href: `/home-projects/${enc(c.projectId)}` } : null),
  },
  {
    key: 'execution',
    label: 'Milestones',
    icon: 'checklist',
    placement: 'more',
    sub: () => MODE_COPY.executionSub,
    target: (c) => {
      const j = primaryJob(c.jobs, true);
      return j ? { kind: 'route', href: `/record/${enc(j.id)}/milestones` } : null;
    },
  },
];

export interface ResolvedMode {
  mode: ProjectMode;
  target: ModeTarget;
}

/** The modes this project can open, split into the bar and the More sheet, in list order. */
export function resolveModes(
  ctx: ProjectModeContext,
  modes: readonly ProjectMode[] = PROJECT_MODES,
): { bar: ResolvedMode[]; more: ResolvedMode[] } {
  const bar: ResolvedMode[] = [];
  const more: ResolvedMode[] = [];
  for (const mode of modes) {
    const target = mode.target(ctx);
    if (!target) continue;
    (mode.placement === 'bar' ? bar : more).push({ mode, target });
  }
  return { bar, more };
}
