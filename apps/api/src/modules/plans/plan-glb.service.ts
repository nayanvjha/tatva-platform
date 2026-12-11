import { Inject, Injectable } from '@nestjs/common';
import type { DbHandle } from '@tatva/db';
import type { PlanScene } from '@tatva/contracts';
import {
  ASSEMBLY_REASON,
  COMPILER_VERSION,
  MANIFOLD_EXECUTOR_VERSION,
  MAX_GLB_BYTES,
  planToGlb,
  planVariantIds,
  specHash,
  type PlanGlbAssembly,
  type PlanGlbEmbedded,
} from '@tatva/design';
import type { Storage } from '@tatva/storage';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';
import { DesignAssetsService } from '../catalogue/design-assets.service';
import { pgArray } from '../catalogue/sql-array';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planAccess } from './plan-access';
import { PREVIEW_EXECUTOR } from './plan-geometry.service';
import { PlanVersionsService } from './plan-versions.service';

/**
 * Embedded model bytes one plan GLB export may hold before it answers 413 (an ESTIMATE to tune:
 * about eight models at the W0.06 upload cap would pass a phone download comfortably). Part
 * assemblies (AHS-P03.4) count against the same budget.
 */
export const PLAN_GLB_MODEL_BUDGET_BYTES = 40 * 1024 * 1024;

/** The newest geometry build of one spec hash for this plan, as the lookup reads it. */
export interface AssemblyBuildRow {
  spec_hash: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  /** Set only for a `done` row whose GLB file is still there. */
  storage_key: string | null;
}

/**
 * AHS-P03.4: what one piece's newest build means for the plan GLB. A finished build with its file
 * is read; a failed one says "3D check failed"; anything else (none yet, queued, running,
 * cancelled, or a file since erased) says "Updating 3D".
 */
export function assemblyState(
  row: AssemblyBuildRow | undefined,
): { read: string } | { reason: string } {
  if (row?.status === 'done' && row.storage_key) return { read: row.storage_key };
  if (row?.status === 'failed') return { reason: ASSEMBLY_REASON.failed };
  return { reason: ASSEMBLY_REASON.updating };
}

/**
 * Scenario 2 W2.09: the plan as a GLB, built on request from a stored version and streamed (not
 * stored). Read access is the version read's own (a stranger gets 404, never a hint the plan
 * exists). Models are read server side from storage, only where their right allows
 * redistribution; the file's extras record which assets were embedded under which licence.
 *
 * AHS-P03.4: while `features.part_model` is on, each piece with a part spec is looked up by the
 * hash of the exported version's own spec, with the current Manifold executor and compiler
 * versions, among this plan's geometry builds only (cache rule T6: an artefact is reached through
 * the asking plan's access check, never another plan's). A finished build is merged in place of the
 * box; otherwise the box carries "Updating 3D" or "3D check failed". The lookup never queues a
 * build (that stays `POST /plans/{id}/geometry-jobs`). With the switch off nothing is looked up and
 * the file is byte for byte what it was before.
 */
@Injectable()
export class PlanGlbService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly versions: PlanVersionsService,
    private readonly assets: DesignAssetsService,
    private readonly flags: FeatureFlagsService,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  async glb(
    actor: UserActor,
    planId: string,
    version?: number,
  ): Promise<{ glb: Uint8Array; embedded: PlanGlbEmbedded[]; version: number }> {
    const v =
      version ??
      (await planAccess(this.handle.db, actor.userId, planId, 'read')).plan.current_version;
    const detail = await this.versions.get(actor, planId, v);
    const models = await this.assets.exportVariantModels(
      planVariantIds(detail.scene),
      PLAN_GLB_MODEL_BUDGET_BYTES,
    );
    let used = 0;
    for (const m of models.values()) used += m.bytes?.byteLength ?? 0;
    const assemblies = await this.assemblies(
      planId,
      detail.scene,
      PLAN_GLB_MODEL_BUDGET_BYTES - used,
    );
    return { ...planToGlb(detail.scene, models, assemblies), version: v };
  }

  /** The part assemblies of a plan version's pieces, keyed by furniture id (empty when off). */
  private async assemblies(
    planId: string,
    scene: PlanScene,
    budget: number,
  ): Promise<Map<string, PlanGlbAssembly>> {
    const out = new Map<string, PlanGlbAssembly>();
    const pieces = scene.furniture.filter((f) => f.part_spec);
    if (pieces.length === 0 || !(await this.flags.isOn('part_model'))) return out;
    const hashes = new Map<string, string>();
    for (const f of pieces) hashes.set(f.id, await specHash(f.part_spec!));
    const wanted = [...new Set(hashes.values())];
    // Newest row per hash for this plan, a finished build with a live file first.
    const rows = (await this.handle.db.execute(sql`
      SELECT DISTINCT ON (g.spec_hash) g.spec_hash, g.status,
             CASE WHEN g.status = 'done' THEN f.storage_key END AS storage_key
        FROM geometry_jobs g
        LEFT JOIN files f ON f.id = g.glb_file_id AND f.deleted_at IS NULL
                         AND f.purpose = 'geometry_preview'
       WHERE g.plan_id = ${planId}
         AND g.spec_hash = ANY(${pgArray(wanted, 'text')})
         AND g.executor_id = ${PREVIEW_EXECUTOR}
         AND g.executor_version = ${MANIFOLD_EXECUTOR_VERSION}
         AND g.compiler_version = ${COMPILER_VERSION}
       ORDER BY g.spec_hash, (g.status = 'done' AND f.storage_key IS NOT NULL) DESC,
                g.created_at DESC`)) as unknown as AssemblyBuildRow[];
    const byHash = new Map(rows.map((r) => [r.spec_hash, r]));
    const read = new Map<string, Uint8Array>();
    let left = budget;
    for (const f of pieces) {
      const hash = hashes.get(f.id)!;
      const state = assemblyState(byHash.get(hash));
      if ('reason' in state) {
        out.set(f.id, { spec_hash: hash, bytes: null, reason: state.reason });
        continue;
      }
      let bytes = read.get(state.read);
      if (!bytes) {
        if (left <= 0) throw new ApiError('PAYLOAD_TOO_LARGE');
        bytes = new Uint8Array(await this.storage.read(state.read, Math.min(left, MAX_GLB_BYTES)));
        left -= bytes.byteLength;
        read.set(state.read, bytes);
      }
      out.set(f.id, { spec_hash: hash, bytes, reason: null });
    }
    return out;
  }
}
