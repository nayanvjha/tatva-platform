import {
  Lock,
  PlanScene,
  PlanSceneAny,
  type PlanLockBreach,
  type PlanFinding,
  type PlanStatusStep,
  type PlanVersionKind,
} from '@tatva/contracts';
import {
  checkLocks,
  currentStatus,
  normalisePlanProvenance,
  roomFinishProblems,
  statusLadder,
  upgradePlan,
  trustCatalogueSizes,
  validatePlan,
  type LadderStep,
  type VerifiedSize,
} from '@tatva/design';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import type { Runner } from '../conversations/conversation-views';

/**
 * The plan store's pure steps, shared by `PlansService` and `HomeProjectsService` (BF-081 moved
 * them here from `PlansService`'s statics, which still point at them, so the two services do not
 * import each other).
 */
export interface PreparedPlan {
  scene: PlanScene;
  findings: PlanFinding[];
  ladder: LadderStep[];
  status: PlanStatusStep;
}

/** The trust step: what is stored is the server's reading of the plan. */
export function preparePlan(
  scene: PlanSceneAny,
  version: number,
  keptReviews: PlanScene['reviews'],
  /**
   * DS-035 (BF-092, D-BF-0921): the catalogue variants confirmed today, for a scene a client
   * sent; a `catalogue_listed` size they do not confirm is stored as `user`. Omitted for scenes
   * the server stored before (restore, duplicate), which were checked when they were saved.
   */
  verified?: ReadonlyMap<string, VerifiedSize>,
  /**
   * BF-141 / DS-055 item 6: the wall ids a stored, submitted site measurement backs on this
   * version. Only the site visit submit path passes any; every other save keeps none, so a client
   * claim of `site_verified` is stored as `sensor`.
   */
  siteVerifiedIds: ReadonlySet<string> = new Set(),
): PreparedPlan {
  const upgraded = upgradePlan(scene);
  const trusted = verified ? trustCatalogueSizes(upgraded, verified) : upgraded;
  const withReviews = { ...trusted, reviews: keptReviews };
  const clean = normalisePlanProvenance(withReviews, version, siteVerifiedIds);
  const parsed = PlanScene.parse(clean);
  // Scenario 2 W2.08: the server checks face finishes and the dado itself (a wall finish on each
  // face, a dado above 0 and below the room's clear height); a client's claim is never trusted.
  for (const room of parsed.rooms) {
    if (!room.face_finishes && !room.dado && !room.ceiling_features) continue;
    // Scenario 2 W2.07: a cove or drop finish must be one allowed on a ceiling. Its fit in the room
    // is checked by the editing command; a later wall move that leaves it too wide is shown as a
    // note on the ceiling plan, never a refused save (D-S2-2702).
    const bad = roomFinishProblems(parsed, room).find(
      (p) =>
        p.field.startsWith('face_finishes.') ||
        p.field.startsWith('dado.') ||
        p.field.startsWith('ceiling_features.'),
    );
    if (bad) throw new ApiError('VALIDATION_FAILED', { field: `rooms.${room.id}.${bad.field}` });
  }
  // BF-141 / DS-053: stored findings include the extended checks (circulation, accessibility).
  const findings = validatePlan(parsed, undefined, { extended: true });
  const ladder = statusLadder(parsed, findings, version);
  return { scene: parsed, findings, ladder, status: currentStatus(ladder) };
}

/**
 * A stored scene of either version, upgraded to `plan-2`. A row that parses as neither is a
 * server fault (500); the error names the plan only, never the scene's content.
 */
export function readStoredPlan(planId: string, stored: unknown): PlanScene {
  const parsed = PlanSceneAny.safeParse(stored);
  if (!parsed.success) throw new Error(`Stored plan ${planId} does not parse as a plan scene`);
  return upgradePlan(parsed.data);
}

/** Inserts one append-only version row with the server's findings and status. */
export async function insertVersionRow(
  tx: Runner,
  id: string,
  version: number,
  ready: PreparedPlan,
  me: string,
  /** DS-011 (0049): what made the version, an optional note, and a restore's source version. */
  meta: {
    kind?: PlanVersionKind;
    note?: string | null;
    restoredFrom?: number | null;
    /** W1.08: the checkpoint's name. */
    label?: string | null;
  } = {},
): Promise<void> {
  const errors = ready.findings.filter((f) => f.severity === 'error').length;
  const warnings = ready.findings.filter((f) => f.severity === 'warning').length;
  // W1.07: the locks in force are copied onto the version as it is written (versions are frozen).
  await tx.execute(sql`
    INSERT INTO home_plan_versions
      (plan_id, version, scene, findings, errors, warnings, status, created_by, kind, note, restored_from,
       locks, label)
    VALUES (${id}, ${version}, ${JSON.stringify(ready.scene)}::jsonb, ${JSON.stringify(ready.findings)}::jsonb,
            ${errors}, ${warnings}, ${ready.status}, ${me}, ${meta.kind ?? 'save'}, ${meta.note ?? null},
            ${meta.restoredFrom ?? null},
            (SELECT coalesce(jsonb_agg(l.lock ORDER BY l.created_at, l.id), '[]'::jsonb)
               FROM plan_locks l WHERE l.plan_id = ${id} AND l.removed_at IS NULL),
            ${meta.label ?? null})`);
}

/** W1.07: the locks a plan keeps now, oldest first. Rows that no longer parse are skipped. */
export async function currentLocks(tx: Runner, planId: string): Promise<Lock[]> {
  const rows = (await tx.execute(sql`
    SELECT lock FROM plan_locks WHERE plan_id = ${planId} AND removed_at IS NULL
     ORDER BY created_at, id`)) as unknown as { lock: unknown }[];
  return rows.flatMap((r) => {
    const parsed = Lock.safeParse(typeof r.lock === 'string' ? JSON.parse(r.lock) : r.lock);
    return parsed.success ? [parsed.data] : [];
  });
}

/** W1.07: the locks a change from the stored scene to the new one breaks (BF-070 `checkLocks`). */
export async function lockBreaches(
  tx: Runner,
  planId: string,
  before: PlanScene,
  after: PlanScene,
): Promise<PlanLockBreach[]> {
  const locks = await currentLocks(tx, planId);
  return checkLocks(before, after, locks).map((b) => ({
    lock_id: b.lock_id,
    kind: locks.find((l) => l.id === b.lock_id)!.kind,
    message: b.message,
  }));
}

/** W1.07: refuses a version that breaks a kept lock (409 PLAN_LOCKED); nothing is written. */
export async function assertLocksKept(
  tx: Runner,
  planId: string,
  before: PlanScene,
  after: PlanScene,
): Promise<void> {
  const breaches = await lockBreaches(tx, planId, before, after);
  if (breaches.length > 0) throw new ApiError('PLAN_LOCKED', { breaches });
}
