import {
  HomeProjectDetail,
  PlanDetail,
  type HomeRequirements,
  type Lock,
  type PlanConversationTurn,
  type PlanScene,
} from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';
import {
  readPlanConversation,
  readPlanLocks,
  readPlanRequirements,
} from '../conversation/draft-store';
import { deletePlan, listPlans, loadPlan, type StoredPlanMeta } from '../store';
import { readLinks, removeLink, writeLink } from './link';

/**
 * BF-081 item 4 (D-BF-0811, REVIEW) with DS-010 task 11: moving this browser's designs to the
 * account. It reads BF-080's IndexedDB store (through `store.ts`), not the old localStorage
 * index. Each design moves as one home project holding its requirements, conversation and locks
 * (D-BF-0812), with one plan whose version 1 is the design's current scene. Named browser
 * versions and uploaded images stay in this browser (DS-012 is not built). Copies stay until the
 * person chooses "Remove the copies on this laptop".
 */
export const MOVE_COPY = {
  title: 'Move your designs to your account',
  body: 'These designs are saved in this browser. Move them to your account to open them on any device.',
  none: 'There are no designs in this browser to move.',
  move: 'Move to my account',
  not_now: 'Not now',
  moving: (n: number, of: number) => `Moving design ${n} of ${of}`,
  done_one: '1 design is now in your account.',
  done_many: (n: number) => `${n} designs are now in your account.`,
  failed: (n: number) =>
    n === 1
      ? '1 design did not move. It is still on this laptop. Try again.'
      : `${n} designs did not move. They are still on this laptop. Try again.`,
  kept: 'The copies stay in this browser until you remove them. Named versions and plan images stay in this browser only.',
  remove: 'Remove the copies on this laptop',
  removed: 'The copies on this laptop were removed.',
  keep: 'Keep the copies',
  close: 'Close',
  try_again: 'Try again',
  menu: 'Move designs from this browser',
} as const;

export interface DeviceDesign {
  meta: StoredPlanMeta;
  moved: boolean;
}

/** Every design saved in this browser, with whether it already has an account copy. */
export async function deviceDesigns(): Promise<DeviceDesign[]> {
  const links = readLinks();
  return (await listPlans()).map((meta) => ({ meta, moved: Boolean(links[meta.id]) }));
}

export interface MovePayload {
  scene: PlanScene;
  requirements: HomeRequirements | null;
  turns: PlanConversationTurn[];
  locks: Lock[];
}

/** What moves with one design: the plan, its requirements, conversation and locks. */
export async function movePayload(id: string): Promise<MovePayload | null> {
  const scene = await loadPlan(id);
  if (!scene) return null;
  return {
    scene,
    requirements: readPlanRequirements(id),
    turns: (readPlanConversation(id)?.turns ?? []).slice(-200),
    locks: readPlanLocks(id).slice(0, 50),
  };
}

export interface MoveResult {
  moved: string[];
  failed: string[];
}

type Fetcher = typeof fetch;

/**
 * Moves the chosen designs one by one. A failure leaves that design's browser copy untouched
 * and lists it; designs that moved are linked (`moved_to`) and keep their browser copy.
 */
export async function moveDesigns(
  ids: readonly string[],
  userId: string,
  onProgress?: (n: number, of: number) => void,
  fetcher?: Fetcher,
): Promise<MoveResult> {
  const result: MoveResult = { moved: [], failed: [] };
  let n = 0;
  for (const id of ids) {
    n += 1;
    onProgress?.(n, ids.length);
    const payload = await movePayload(id).catch(() => null);
    if (!payload) {
      result.failed.push(id);
      continue;
    }
    const project = await memberFetch(
      '/home-projects',
      HomeProjectDetail,
      {
        method: 'POST',
        body: {
          name: payload.scene.name.slice(0, 80) || 'My home',
          ...(payload.requirements ? { requirements: payload.requirements } : {}),
          design: { turns: payload.turns, locks: payload.locks },
        },
      },
      fetcher,
    );
    if (!project.ok) {
      result.failed.push(id);
      continue;
    }
    const plan = await memberFetch(
      '/plans',
      PlanDetail,
      {
        method: 'POST',
        body: { scene: { ...payload.scene, reviews: [] }, project_id: project.data.id },
      },
      fetcher,
    );
    if (!plan.ok) {
      // Do not leave an empty project behind; the browser copy stays as it was.
      await memberFetch(`/home-projects/${project.data.id}`, null, { method: 'DELETE' }, fetcher);
      result.failed.push(id);
      continue;
    }
    writeLink(id, {
      moved_to: plan.data.id,
      project_id: project.data.id,
      version: plan.data.current_version,
      user_id: userId,
    });
    result.moved.push(id);
  }
  return result;
}

/**
 * "Remove the copies on this laptop": deletes the browser copies of designs that moved. The
 * design open in the editor is kept (it is the working copy of the account plan).
 */
export async function removeDeviceCopies(
  ids: readonly string[],
  keep: string | null,
): Promise<void> {
  for (const id of ids) {
    if (id === keep) continue;
    await deletePlan(id);
    removeLink(id);
  }
}
