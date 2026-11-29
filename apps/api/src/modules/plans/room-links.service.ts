import { Inject, Injectable } from '@nestjs/common';
import {
  DesignSceneAny,
  PlanRoomLinkBase,
  type CreateRoomLinkResult,
  type PlanLinkForDesign,
  type PlanRoomLink,
  type PlanRoomLinkList,
  type PlanScene,
  type RoomChangesApplied,
  type RoomLinkDifference,
  type RoomLinkDifferences,
} from '@tatva/contracts';
import {
  applyRoomChangesToPlan,
  normaliseSceneStates,
  projectPlanRoom,
  reconcilePlanRoom,
  upgradeScene,
  validateScene,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { PlansService } from './plans.service';
import { LiveRulesService } from '../rulebook/live-rules.service';

interface LinkRow {
  id: string;
  plan_id: string;
  plan_room_id: string;
  design_project_id: string;
  linked_plan_version: number;
  linked_design_version: number;
  reviewed_plan_version: number;
  reviewed_design_version: number;
  base: unknown;
  created_at: string | Date;
  plan_version: number;
  design_version: number;
}

/** An engine difference as the contract carries it. */
const toDifference = (d: {
  key: string;
  label: string;
  kind: RoomLinkDifference['kind'];
  changed_in: RoomLinkDifference['changed_in'];
  plan: number | string | null;
  room: number | string | null;
}): RoomLinkDifference => ({
  key: d.key.slice(0, 120),
  message: d.label.slice(0, 400),
  kind: d.kind,
  changed_in: d.changed_in,
  plan_value: d.plan,
  room_value: d.room,
});

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

const LINK_COLUMNS = sql`
  l.id, l.plan_id, l.plan_room_id, l.design_project_id, l.linked_plan_version,
  l.linked_design_version, l.reviewed_plan_version, l.reviewed_design_version, l.base, l.created_at,
  p.current_version AS plan_version, d.current_version AS design_version`;
const LINK_FROM = sql`
  plan_room_links l
  JOIN home_plans p ON p.id = l.plan_id AND p.deleted_at IS NULL
  JOIN design_projects d ON d.id = l.design_project_id AND d.deleted_at IS NULL`;

/**
 * EC-012 stage 1 = DS-037 (home design ecosystem Prompt 012, D-EC-04, ADR 0009): a plan room opened
 * in the room designer. The room is projected with DS-007 and stored as an ordinary design project,
 * so installed phone builds open it unchanged. The link remembers the common base; differences are
 * worked out on read with DS-007's reconcile. Nothing is copied across either way (D-EC-1202).
 */
@Injectable()
export class RoomLinksService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly settings: SettingsService,
    private readonly live: LiveRulesService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  /** `features.plan_studio` for every link route; `features.design_studio` too where a room is read or made. */
  private async assertOn(design: boolean): Promise<void> {
    await this.plans.assertOn();
    if (design) await this.assertDesignOn();
  }

  private async assertDesignOn(): Promise<void> {
    const flag = await this.settings.get(SETTING.designFeatures.key, SETTING.designFeatures.schema);
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  async create(actor: UserActor, planId: string, roomId: string): Promise<CreateRoomLinkResult> {
    await this.assertOn(true);
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.designLimits.key, SETTING.designLimits.schema);
    return this.db.transaction(async (tx) => {
      const plan = await this.plan(tx, me, planId, true);
      const [existing] = (await tx.execute(sql`
        SELECT design_project_id FROM plan_room_links
         WHERE plan_id = ${planId} AND plan_room_id = ${roomId}`)) as unknown as {
        design_project_id: string;
      }[];
      if (existing) {
        throw new ApiError('ROOM_ALREADY_LINKED', {
          design_project_id: existing.design_project_id,
        });
      }
      const room = plan.scene.rooms.find((r) => r.id === roomId);
      if (!room) throw new ApiError('NOT_FOUND');
      const projection = projectPlanRoom(plan.scene, roomId, { planVersion: plan.version });
      if (!projection.ok) {
        throw new ApiError('ROOM_NOT_PROJECTABLE', {
          reason: projection.refusal,
          message: projection.message,
        });
      }
      await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM design_projects
         WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
      if (Number(count?.n ?? 0) >= limits.projects_per_user) {
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.projects_per_user });
      }
      // Stored as the design module stores a save: states normalised, v2, the server's report.
      const scene = upgradeScene(normaliseSceneStates(projection.scene));
      const report = validateScene(scene, { rules: this.live.forScene(scene) });
      const title = `${plan.title}: ${room.name}`.slice(0, 120);
      const [project] = (await tx.execute(sql`
        INSERT INTO design_projects (owner_user_id, title, room_type, current_version, home_project_id)
        VALUES (${me}, ${title}, ${scene.room.room_type}::room_type, 1,
                (SELECT hp.id FROM home_plans p JOIN home_projects hp ON hp.id = p.project_id
                  WHERE p.id = ${planId} AND hp.owner_user_id = ${me} AND hp.deleted_at IS NULL))
        RETURNING id`)) as unknown as { id: string }[];
      await tx.execute(sql`
        INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
        VALUES (${project!.id}, 1, ${JSON.stringify(scene)}::jsonb, ${JSON.stringify(report)}::jsonb,
                ${report.errors}, ${report.warnings}, ${report.readiness}, ${me})`);
      const [link] = (await tx.execute(sql`
        INSERT INTO plan_room_links
          (owner_user_id, plan_id, plan_room_id, design_project_id, linked_plan_version,
           linked_design_version, reviewed_plan_version, reviewed_design_version, base)
        VALUES (${me}, ${planId}, ${roomId}, ${project!.id}, ${plan.version}, 1, ${plan.version}, 1,
                ${JSON.stringify(projection.base)}::jsonb)
        RETURNING id`)) as unknown as { id: string }[];
      return {
        link: this.toLink(await this.row(tx, me, link!.id)),
        design_project_id: project!.id,
        notes: projection.notes.map((n) => ({ code: n.code, message: n.message, ref: n.ref })),
      };
    });
  }

  async list(actor: UserActor, planId: string): Promise<PlanRoomLinkList> {
    await this.assertOn(false);
    await this.plan(this.db, actor.userId, planId, false);
    const rows = (await this.db.execute(sql`
      SELECT ${LINK_COLUMNS} FROM ${LINK_FROM}
       WHERE l.plan_id = ${planId} AND l.owner_user_id = ${actor.userId}
       ORDER BY l.created_at`)) as unknown as LinkRow[];
    return { items: rows.map((r) => this.toLink(r)) };
  }

  async differences(
    actor: UserActor,
    planId: string,
    linkId: string,
  ): Promise<RoomLinkDifferences> {
    await this.assertOn(true);
    const row = await this.row(this.db, actor.userId, linkId);
    if (row.plan_id !== planId) throw new ApiError('NOT_FOUND');
    return this.report(row, actor.userId);
  }

  async review(
    actor: UserActor,
    planId: string,
    linkId: string,
    versions: { plan_version: number; design_version: number },
  ): Promise<PlanRoomLink> {
    await this.assertOn(false);
    return this.db.transaction(async (tx) => {
      const row = await this.row(tx, actor.userId, linkId, true);
      if (row.plan_id !== planId) throw new ApiError('NOT_FOUND');
      if (
        versions.plan_version > row.plan_version ||
        versions.design_version > row.design_version
      ) {
        throw new ApiError('DESIGN_VERSION_CONFLICT', {
          plan_version: row.plan_version,
          design_version: row.design_version,
        });
      }
      await tx.execute(sql`
        UPDATE plan_room_links
           SET reviewed_plan_version = GREATEST(reviewed_plan_version, ${versions.plan_version}),
               reviewed_design_version = GREATEST(reviewed_design_version, ${versions.design_version})
         WHERE id = ${linkId}`);
      return this.toLink(await this.row(tx, actor.userId, linkId));
    });
  }

  /**
   * EC-012 stage 2 (D-EC-1206, ADR 0009 point 3): the room designer's own changes written to the
   * plan, only when the member asks. A preview writes nothing. Otherwise the plan gets one new
   * version (through the ordinary save, so its version check, limits and findings apply) and the
   * link's base takes the applied values, so they no longer show as differences. Changes made in
   * the plan, conflicts and anything the plan cannot take exactly stay for review.
   */
  async applyRoomChanges(
    actor: UserActor,
    planId: string,
    linkId: string,
    body: { plan_version: number; design_version: number; preview: boolean },
  ): Promise<RoomChangesApplied> {
    await this.assertOn(true);
    const me = actor.userId;
    const row = await this.row(this.db, me, linkId);
    if (row.plan_id !== planId) throw new ApiError('NOT_FOUND');
    if (
      body.plan_version !== Number(row.plan_version) ||
      body.design_version !== Number(row.design_version)
    ) {
      throw new ApiError('DESIGN_VERSION_CONFLICT', {
        plan_version: Number(row.plan_version),
        design_version: Number(row.design_version),
      });
    }
    const plan = await this.plan(this.db, me, planId, false);
    const scene = await this.designScene(row);
    const base = PlanRoomLinkBase.parse(row.base);
    const result = applyRoomChangesToPlan({ base, plan: plan.scene, scene });
    const out = (
      link: PlanRoomLink,
      planVersion: number,
      preview: boolean,
    ): RoomChangesApplied => ({
      preview,
      applied: result.applied.map(toDifference),
      skipped: result.skipped.map((s) => ({
        difference: toDifference(s.difference),
        reason: s.reason,
        message: s.message.slice(0, 400),
      })),
      neighbours_changed: result.neighbours_changed.slice(0, 50).map((n) => n.slice(0, 200)),
      plan_version: planVersion,
      link,
    });
    if (body.preview || result.applied.length === 0) {
      return out(this.toLink(row), Number(row.plan_version), body.preview);
    }
    const roomName = plan.scene.rooms.find((r) => r.id === row.plan_room_id)?.name ?? 'room';
    const saved = await this.plans.save(actor, planId, {
      base_version: Number(row.plan_version),
      scene: result.plan,
      kind: 'save',
      note: `Room designer changes: ${roomName}`.slice(0, 200),
    });
    const nextBase = PlanRoomLinkBase.parse({
      ...result.base,
      plan_version: saved.current_version,
    });
    return this.db.transaction(async (tx) => {
      await this.row(tx, me, linkId, true);
      await tx.execute(sql`
        UPDATE plan_room_links
           SET base = ${JSON.stringify(nextBase)}::jsonb,
               reviewed_plan_version = GREATEST(reviewed_plan_version, ${saved.current_version}),
               reviewed_design_version = GREATEST(reviewed_design_version, ${Number(row.design_version)})
         WHERE id = ${linkId}`);
      return out(this.toLink(await this.row(tx, me, linkId)), saved.current_version, false);
    });
  }

  /** Removes the link only; the plan and the room design both stay. */
  async unlink(actor: UserActor, planId: string, linkId: string): Promise<void> {
    await this.assertOn(false);
    const row = await this.row(this.db, actor.userId, linkId);
    if (row.plan_id !== planId) throw new ApiError('NOT_FOUND');
    await this.db.execute(sql`DELETE FROM plan_room_links WHERE id = ${linkId}`);
  }

  /** The phone's read: 404 when the room has no plan (or a switch is off). */
  async forDesign(actor: UserActor, projectId: string): Promise<PlanLinkForDesign> {
    await this.assertDesignOn();
    const planOn = await this.settings.get(SETTING.planFeatures.key, SETTING.planFeatures.schema);
    if (!planOn.enabled) throw new ApiError('NOT_FOUND');
    const [hit] = (await this.db.execute(sql`
      SELECT l.id FROM ${LINK_FROM}
       WHERE l.design_project_id = ${projectId} AND l.owner_user_id = ${actor.userId}`)) as unknown as {
      id: string;
    }[];
    if (!hit) throw new ApiError('NOT_FOUND');
    const row = await this.row(this.db, actor.userId, hit.id);
    const report = await this.report(row, actor.userId);
    const plan = await this.plan(this.db, actor.userId, row.plan_id, false);
    const room = plan.scene.rooms.find((r) => r.id === row.plan_room_id);
    const needsReview = report.link.plan_changed || report.link.room_changed;
    const differences = needsReview ? report.differences : [];
    return {
      link_id: row.id,
      plan_id: row.plan_id,
      plan_title: plan.title,
      room_name: room?.name ?? PlanRoomLinkBase.parse(row.base).room_id,
      plan_version: row.plan_version,
      design_version: row.design_version,
      differences_count: differences.length,
      differences,
      needs_review: needsReview && differences.length > 0,
    };
  }

  // -------------------------------------------------------------------------------------------

  private async report(row: LinkRow, me: string): Promise<RoomLinkDifferences> {
    const plan = await this.plan(this.db, me, row.plan_id, false);
    const result = reconcilePlanRoom({
      base: PlanRoomLinkBase.parse(row.base),
      plan: plan.scene,
      scene: await this.designScene(row),
    });
    return {
      link: this.toLink(row),
      plan_version: row.plan_version,
      design_version: row.design_version,
      status: result.status,
      differences: result.differences.map(toDifference),
    };
  }

  private async plan(
    runner: Runner,
    me: string,
    planId: string,
    lock: boolean,
  ): Promise<{ title: string; version: number; scene: PlanScene }> {
    const rows = (await runner.execute(sql`
      SELECT p.id, p.title, p.current_version, v.scene
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.id = ${planId} AND p.owner_user_id = ${me} AND p.deleted_at IS NULL
       ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as {
      id: string;
      title: string;
      current_version: number;
      scene: unknown;
    }[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return {
      title: row.title,
      version: Number(row.current_version),
      scene: PlansService.readStored(row.id, row.scene),
    };
  }

  private async row(runner: Runner, me: string, linkId: string, lock = false): Promise<LinkRow> {
    const rows = (await runner.execute(sql`
      SELECT ${LINK_COLUMNS} FROM ${LINK_FROM}
       WHERE l.id = ${linkId} AND l.owner_user_id = ${me}
       ${lock ? sql`FOR UPDATE OF l` : sql``}`)) as unknown as LinkRow[];
    if (!rows[0]) throw new ApiError('NOT_FOUND');
    return rows[0];
  }

  private async designScene(row: LinkRow): Promise<DesignSceneAny> {
    const [design] = (await this.db.execute(sql`
      SELECT v.scene FROM design_versions v
       WHERE v.project_id = ${row.design_project_id} AND v.version = ${row.design_version}`)) as unknown as {
      scene: unknown;
    }[];
    if (!design) throw new ApiError('NOT_FOUND');
    return DesignSceneAny.parse(design.scene);
  }

  private toLink(r: LinkRow): PlanRoomLink {
    const planVersion = Number(r.plan_version);
    const designVersion = Number(r.design_version);
    return {
      id: r.id,
      plan_id: r.plan_id,
      plan_room_id: r.plan_room_id,
      design_project_id: r.design_project_id,
      linked_plan_version: Number(r.linked_plan_version),
      linked_design_version: Number(r.linked_design_version),
      reviewed_plan_version: Number(r.reviewed_plan_version),
      reviewed_design_version: Number(r.reviewed_design_version),
      plan_changed: planVersion > Number(r.reviewed_plan_version),
      room_changed: designVersion > Number(r.reviewed_design_version),
      created_at: iso(r.created_at),
    };
  }
}
