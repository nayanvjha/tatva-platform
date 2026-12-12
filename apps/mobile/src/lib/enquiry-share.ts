import {
  EnquiryProjectShare,
  HomeProjectDetail,
  type EnquiryProjectShareInput,
  type PlanBrief,
  type SpineProject,
} from '@tatva/contracts';
import { api, ApiError } from './api';
import { featureState, type Features } from './features';
import { spineApi, spineOn } from './project-spine';

/**
 * P2.5 design parity (screens 083 to 087): share parts of one of the homeowner's home projects with
 * the enquiry they are writing. Behind `enquiry_project_share` (a legal gate, off everywhere until
 * the founder signs off the sharing words) and the project spine. Reads only existing routes for
 * the choices: `/me/projects`, `/home-projects/{id}` (the brief and plans) and the project's board
 * assets. The server checks every id again; these reads only decide what to offer.
 */
const enc = encodeURIComponent;

export function enquiryShareOn(f: Features): boolean {
  return featureState(f, 'enquiry_project_share') === 'on' && spineOn(f);
}

/** Projects the person owns and has not archived away; only the owner can share. */
export function ownedProjects(list: SpineProject[]): SpineProject[] {
  return list.filter((p) => p.role === 'owner');
}

export interface ShareOptions {
  projectId: string;
  projectName: string;
  brief: PlanBrief | null;
  boards: { id: string; title: string }[];
  /** Saved plans only (version 1 or later): an unsaved plan has nothing to show. */
  plans: { id: string; title: string; version: number }[];
}

/**
 * What exists on the project, so the checklist offers nothing that is not there (084: "This
 * project has no brief yet."). The plans read is behind Plan Studio: when it is off (404), the
 * project simply offers no brief and no plans.
 */
export async function loadShareOptions(
  projectId: string,
  projectName: string,
): Promise<ShareOptions> {
  const [detail, boards] = await Promise.all([
    api
      .request(`/home-projects/${enc(projectId)}`, { schema: HomeProjectDetail, screenId: 'M-03' })
      .catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }),
    spineApi.assets(projectId, 'kind=board&limit=60'),
  ]);
  return {
    projectId,
    projectName: detail?.name ?? projectName,
    brief: detail?.brief ?? null,
    boards: boards.data
      .filter((a) => a.kind === 'board' && a.available && a.ref_id)
      .map((a) => ({ id: a.ref_id!, title: a.title })),
    plans: (detail?.plans ?? [])
      .filter((p) => p.current_version >= 1)
      .map((p) => ({ id: p.id, title: p.title, version: p.current_version })),
  };
}

export interface ShareChoice {
  brief: boolean;
  boardIds: string[];
  planIds: string[];
}

export const emptyChoice = (): ShareChoice => ({ brief: false, boardIds: [], planIds: [] });

/** Everything that exists starts ticked (083 shows all three ticked); the person unticks. */
export function defaultChoice(o: ShareOptions): ShareChoice {
  return {
    brief: o.brief !== null,
    boardIds: o.boards.map((b) => b.id),
    planIds: o.plans.map((p) => p.id),
  };
}

export function choiceCount(c: ShareChoice): number {
  return (c.brief ? 1 : 0) + c.boardIds.length + c.planIds.length;
}

/** Only what is ticked and still offered; never an id the options do not hold. */
export function shareBody(o: ShareOptions, c: ShareChoice): EnquiryProjectShareInput {
  return {
    project_id: o.projectId,
    brief: c.brief && o.brief !== null,
    board_ids: o.boards.filter((b) => c.boardIds.includes(b.id)).map((b) => b.id),
    plan_ids: o.plans.filter((p) => c.planIds.includes(p.id)).map((p) => p.id),
  };
}

/** The "{name} will see" lines (083 to 085), in the order the server stores them. */
export function willSeeLines(o: ShareOptions, c: ShareChoice): string[] {
  const body = shareBody(o, c);
  return [
    ...(body.brief ? [`Brief, ${o.projectName}`] : []),
    ...o.boards.filter((b) => body.board_ids.includes(b.id)).map((b) => `Board, ${b.title}`),
    ...o.plans
      .filter((p) => body.plan_ids.includes(p.id))
      .map((p) => `Plan version ${p.version}, ${p.title}`),
  ];
}

/** The chosen project's one-line summary (085: "Brief, 1 board, plan version 7"). */
export function choiceSummary(o: ShareOptions, c: ShareChoice): string {
  const body = shareBody(o, c);
  const parts: string[] = [];
  if (body.brief) parts.push('Brief');
  if (body.board_ids.length)
    parts.push(`${body.board_ids.length} ${body.board_ids.length === 1 ? 'board' : 'boards'}`);
  for (const p of o.plans.filter((x) => body.plan_ids.includes(x.id)))
    parts.push(`plan version ${p.version}`);
  return parts.join(', ');
}

export const enquiryShareApi = {
  projects: () => spineApi.projects(),
  /** 087: what was shared with this conversation; 404 for anyone else or with the switch off. */
  read: (conversationId: string, shareId: string) =>
    api.request(`/conversations/${enc(conversationId)}/project-shares/${enc(shareId)}`, {
      schema: EnquiryProjectShare,
      screenId: 'M-02',
    }),
};
