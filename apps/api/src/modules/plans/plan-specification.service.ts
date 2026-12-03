import { Inject, Injectable } from '@nestjs/common';
import {
  colourSourceProblem,
  PlanSceneAny,
  SPEC_CSV_COLUMNS,
  SPEC_SUBJECT_SURFACE,
  type SpecColour,
  type SpecColourIn,
  type SpecColourList,
  type SpecColourQuery,
  type SpecificationLine,
  type SpecOptions,
  type SpecificationLineIn,
  type SpecificationList,
  type SpecSample,
  type SpecSubjectKind,
} from '@tatva/contracts';
import { specSubjects, upgradePlan } from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor, UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { planAccess, roleCan } from './plan-access';
import { PlanSamplesService } from './plan-samples.service';
import { PlansService } from './plans.service';
import { lineHash } from './spec-line-hash';

interface LineRow {
  id: string;
  plan_id: string;
  subject_kind: SpecSubjectKind;
  subject_id: string;
  state: SpecificationLine['state'];
  requires_exact: boolean;
  sheen: string | null;
  coats: number | null;
  notes: string | null;
  proposed_at_version: number | null;
  locked_at_version: number | null;
  updated_at: string;
  variant_id: string | null;
  finish_id: string | null;
  colour_id: string | null;
  // Joined product facts.
  v_code: string | null;
  v_label: string | null;
  v_sku: string | null;
  v_w: number | null;
  v_d: number | null;
  v_h: number | null;
  v_retired: boolean | null;
  p_name: string | null;
  vm_name: string | null;
  f_label: string | null;
  f_family: string | null;
  f_sheen: string | null;
  c_code: string | null;
  c_name: string | null;
  c_system: string | null;
  c_sheen: string | null;
  c_source_kind: string | null;
  c_source_ref: string | null;
  cm_name: string | null;
  av_status: string | null;
  av_as_of: string | null;
  av_cities: number | null;
}

const LINE_SELECT = sql`
  SELECT s.id, s.plan_id, s.subject_kind, s.subject_id, s.state, s.requires_exact, s.sheen, s.coats,
         s.notes, s.proposed_at_version, s.locked_at_version,
         to_char(s.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at,
         s.variant_id, s.finish_id, s.colour_id,
         v.code AS v_code, v.label AS v_label, v.maker_sku AS v_sku, v.width_mm AS v_w,
         v.depth_mm AS v_d, v.height_mm AS v_h,
         (v.status = 'retired' OR p.status = 'retired') AS v_retired, p.name AS p_name,
         vm.name AS vm_name,
         f.label AS f_label, f.family AS f_family, f.sheen AS f_sheen,
         c.code AS c_code, c.name AS c_name, c.system AS c_system, c.sheen AS c_sheen,
         c.source_kind AS c_source_kind, c.source_ref AS c_source_ref, cm.name AS cm_name,
         av.status AS av_status, to_char(av.as_of, 'YYYY-MM-DD') AS av_as_of, av.cities AS av_cities
    FROM spec_items s
    LEFT JOIN catalogue_variants v ON v.id = s.variant_id
    LEFT JOIN catalogue_products p ON p.id = v.product_id
    LEFT JOIN catalogue_makers vm ON vm.id = p.maker_id
    LEFT JOIN catalogue_finishes f ON f.id = s.finish_id
    LEFT JOIN spec_colours c ON c.id = s.colour_id
    LEFT JOIN catalogue_makers cm ON cm.id = c.maker_id
    LEFT JOIN LATERAL (
      SELECT min(a.as_of) AS as_of, count(*)::int AS cities,
             CASE WHEN bool_or(a.status = 'available') THEN 'available'
                  WHEN bool_or(a.status = 'made_to_order') THEN 'made_to_order'
                  ELSE 'not_available' END AS status
        FROM catalogue_availability a WHERE a.variant_id = s.variant_id
      HAVING count(*) > 0) av ON true`;

/** CSV cell: quoted, with a leading formula character neutralised (spreadsheet injection). */
function csvCell(v: string | number | null): string {
  let s = v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * Scenario 2 W3.01: exact product specification lines of a plan, and the staff colour codes they
 * may name. Members: read with the plan (any reader), write as owner or editor (a viewer or
 * commenter is 403, a person without the plan 404). Behind `features.plan_specification` (404
 * while off) and the plan studio switch. Every product fact comes from the catalogue records and
 * `spec_colours`, never from model text; a colour code is never stored without a source.
 */
@Injectable()
export class PlanSpecificationService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly flags: FeatureFlagsService,
    private readonly audit: AuditService,
    private readonly samples: PlanSamplesService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on() {
    await this.plans.assertOn();
    await this.flags.assertOn('plan_specification', () => new ApiError('NOT_FOUND'));
  }

  /** W3.02: the line's content hash (maker, code, variant, finish, colour, sheen). */
  private static hashOf(r: LineRow): string {
    return lineHash({
      id: r.id,
      variant_id: r.variant_id,
      finish_id: r.finish_id,
      colour_id: r.colour_id,
      sheen: r.sheen,
      maker: r.vm_name ?? r.cm_name,
      code: r.v_sku ?? r.v_code ?? r.c_code,
    });
  }

  private static view(
    r: LineRow,
    subjects: Map<string, string | null>,
    sample: SpecSample | null,
  ): SpecificationLine {
    const kind = r.variant_id ? 'variant' : r.finish_id ? 'finish' : 'colour';
    const key = `${r.subject_kind}|${r.subject_id}`;
    return {
      id: r.id,
      plan_id: r.plan_id,
      subject_kind: r.subject_kind,
      subject_id: r.subject_id,
      room_id: subjects.get(key) ?? null,
      orphan: !subjects.has(key),
      state: r.state,
      requires_exact: r.requires_exact,
      sheen: r.sheen,
      coats: r.coats,
      notes: r.notes,
      proposed_at_version: r.proposed_at_version,
      locked_at_version: r.locked_at_version,
      product:
        kind === 'variant'
          ? {
              kind,
              maker: r.vm_name,
              code: r.v_code,
              sku: r.v_sku,
              name: [r.p_name, r.v_label].filter(Boolean).join(', '),
              finish: null,
              family: null,
              size_mm: { width: r.v_w!, depth: r.v_d!, height: r.v_h! },
              sheen: null,
              source: null,
              retired: r.v_retired === true,
            }
          : kind === 'finish'
            ? {
                kind,
                maker: null,
                code: null,
                sku: null,
                name: r.f_label ?? '',
                finish: r.f_label,
                family: r.f_family,
                size_mm: null,
                sheen: r.f_sheen,
                source: null,
                retired: false,
              }
            : {
                kind,
                maker: r.cm_name,
                code: r.c_code,
                sku: null,
                name: r.c_name ?? '',
                finish: r.c_system,
                family: 'paint',
                size_mm: null,
                sheen: r.c_sheen,
                source: `${r.c_source_kind}: ${r.c_source_ref}`,
                retired: false,
              },
      availability:
        r.av_status && r.av_as_of
          ? { status: r.av_status, as_of: r.av_as_of, cities: r.av_cities ?? 0 }
          : null,
      updated_at: r.updated_at,
      sample_state: sample ? sample.state : 'none',
      sample,
    };
  }

  /** The subjects of the plan's current version: `kind|id` to the room id (null for an element). */
  private static subjectList(scene: unknown) {
    const parsed = PlanSceneAny.safeParse(scene);
    return parsed.success ? specSubjects(upgradePlan(parsed.data)) : [];
  }

  private static subjects(scene: unknown): Map<string, string | null> {
    return new Map(
      PlanSpecificationService.subjectList(scene).map(
        (s) => [`${s.kind}|${s.id}`, s.room_id] as const,
      ),
    );
  }

  async list(actor: UserActor, planId: string): Promise<SpecificationList> {
    await this.on();
    const { plan, role } = await planAccess(this.db, actor.userId, planId, 'read');
    const [owner] = plan.project_id
      ? ((await this.db.execute(sql`
          SELECT owner_user_id FROM home_projects
           WHERE id = ${plan.project_id} AND deleted_at IS NULL`)) as unknown as {
          owner_user_id: string;
        }[])
      : [];
    const rows = (await this.db.execute(sql`${LINE_SELECT}
      WHERE s.plan_id = ${planId}
      ORDER BY s.subject_kind, s.subject_id, s.created_at, s.id`)) as unknown as LineRow[];
    const list = PlanSpecificationService.subjectList(plan.scene);
    const subjects = new Map(list.map((x) => [`${x.kind}|${x.id}`, x.room_id] as const));
    const samples = await this.samples.forPlan(
      actor.userId,
      planId,
      new Map(rows.map((r) => [r.id, PlanSpecificationService.hashOf(r)] as const)),
    );
    return {
      current_version: plan.current_version,
      project_id: plan.project_id,
      can_write: roleCan(role, 'write'),
      can_decide_samples: owner?.owner_user_id === actor.userId,
      lines: rows.map((r) =>
        PlanSpecificationService.view(r, subjects, samples.get(r.id) ?? null),
      ),
      subjects: list,
    };
  }

  /** What a line may name for a surface: fitting finishes, sourced colours, active variants. */
  async options(actor: UserActor, planId: string, kind: SpecSubjectKind): Promise<SpecOptions> {
    await this.on();
    await planAccess(this.db, actor.userId, planId, 'read');
    const surface = SPEC_SUBJECT_SURFACE[kind];
    const finishes = (await this.db.execute(sql`
      SELECT id, label, family, sheen FROM catalogue_finishes
       WHERE ${surface} = ANY(surfaces) ORDER BY family, label LIMIT 500`)) as unknown as SpecOptions['finishes'];
    const { items: colours } = await this.colours({});
    const variants = (await this.db.execute(sql`
      SELECT v.id, m.name AS maker, p.name || ', ' || v.label AS name, v.code, v.maker_sku AS sku
        FROM catalogue_variants v
        JOIN catalogue_products p ON p.id = v.product_id
        JOIN catalogue_makers m ON m.id = p.maker_id
       WHERE v.status = 'active' AND p.status = 'active'
       ORDER BY m.name, p.name, v.code LIMIT 500`)) as unknown as SpecOptions['variants'];
    return { finishes, colours, variants };
  }

  /** The schedule as CSV text (maker, code, SKU, finish, size, state; AC-08). */
  async csv(actor: UserActor, planId: string): Promise<string> {
    const { lines } = await this.list(actor, planId);
    const surface: Record<SpecSubjectKind, string> = {
      room_floor: 'Floor',
      wall_face: 'Wall',
      ceiling: 'Ceiling',
      element: 'Element',
    };
    const out = [SPEC_CSV_COLUMNS.map(csvCell).join(',')];
    for (const l of lines) {
      const p = l.product;
      out.push(
        [
          l.room_id,
          surface[l.subject_kind],
          l.subject_id,
          p.maker,
          p.code,
          p.sku,
          p.name,
          p.finish,
          p.size_mm ? `${p.size_mm.width} x ${p.size_mm.depth} x ${p.size_mm.height}` : null,
          l.sheen ?? p.sheen,
          l.coats,
          p.source,
          l.state,
          l.notes,
          [p.retired ? 'Retired product' : null, l.orphan ? 'Not in the current plan' : null]
            .filter(Boolean)
            .join('; ') || null,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return `${out.join('\r\n')}\r\n`;
  }

  async put(
    actor: UserActor,
    planId: string,
    lineId: string,
    body: SpecificationLineIn,
  ): Promise<SpecificationLine> {
    await this.on();
    const me = actor.userId;
    const savedId = await this.db.transaction(async (tx) => {
      const { plan, role } = await planAccess(tx, me, planId, 'read', true);
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      const subjects = PlanSpecificationService.subjects(plan.scene);
      if (!subjects.has(`${body.subject_kind}|${body.subject_id}`))
        throw new ApiError('SPEC_SUBJECT_NOT_FOUND');

      // The product, checked against the catalogue (exists, not retired, fits the surface, exact).
      let exact = false;
      if (body.variant_id) {
        const [v] = (await tx.execute(sql`
          SELECT v.maker_sku, (v.status = 'retired' OR p.status = 'retired') AS retired
            FROM catalogue_variants v JOIN catalogue_products p ON p.id = v.product_id
           WHERE v.id = ${body.variant_id}`)) as unknown as {
          maker_sku: string | null;
          retired: boolean;
        }[];
        if (!v) throw new ApiError('SPEC_PRODUCT_NOT_FOUND');
        if (v.retired) throw new ApiError('SPEC_PRODUCT_RETIRED');
        exact = !!v.maker_sku;
      } else if (body.finish_id) {
        const [f] = (await tx.execute(sql`
          SELECT surfaces FROM catalogue_finishes WHERE id = ${body.finish_id}`)) as unknown as {
          surfaces: string[];
        }[];
        if (!f) throw new ApiError('SPEC_PRODUCT_NOT_FOUND');
        if (!f.surfaces.includes(SPEC_SUBJECT_SURFACE[body.subject_kind]))
          throw new ApiError('SPEC_SURFACE_MISMATCH');
      } else {
        const [c] = (await tx.execute(sql`
          SELECT 1 AS ok FROM spec_colours WHERE id = ${body.colour_id!}`)) as unknown as {
          ok: number;
        }[];
        if (!c) throw new ApiError('SPEC_PRODUCT_NOT_FOUND');
        exact = true;
      }
      if (body.requires_exact && !exact) throw new ApiError('SPEC_EXACT_REQUIRED');

      const proposedAt = body.state === 'proposed' ? plan.current_version : null;
      const [existing] = (await tx.execute(sql`
        SELECT plan_id, state,
               to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
          FROM spec_items WHERE id = ${lineId} FOR UPDATE`)) as unknown as {
        plan_id: string;
        state: string;
        updated_at: string;
      }[];
      if (existing && existing.plan_id !== planId) throw new ApiError('NOT_FOUND');
      if (existing?.state === 'locked') throw new ApiError('SPEC_LOCKED');
      const fields = {
        subject_kind: body.subject_kind,
        subject_id: body.subject_id,
        product: body.variant_id ?? body.finish_id ?? body.colour_id,
        requires_exact: body.requires_exact,
        state: body.state,
      };
      if (existing) {
        if (
          !body.expected_updated_at ||
          Date.parse(body.expected_updated_at) !== Date.parse(existing.updated_at)
        )
          throw new ApiError('SPEC_STALE');
        await tx.execute(sql`
          UPDATE spec_items SET subject_kind = ${body.subject_kind}, subject_id = ${body.subject_id},
                 variant_id = ${body.variant_id ?? null}, finish_id = ${body.finish_id ?? null},
                 colour_id = ${body.colour_id ?? null}, requires_exact = ${body.requires_exact},
                 sheen = ${body.sheen ?? null}, coats = ${body.coats ?? null},
                 notes = ${body.notes ?? null}, state = ${body.state},
                 proposed_at_version = ${proposedAt}, updated_at = clock_timestamp()
           WHERE id = ${lineId}`);
      } else {
        await tx.execute(sql`
          INSERT INTO spec_items (id, plan_id, subject_kind, subject_id, variant_id, finish_id,
                                  colour_id, requires_exact, sheen, coats, notes, state,
                                  proposed_at_version, created_by)
          VALUES (${lineId}, ${planId}, ${body.subject_kind}, ${body.subject_id},
                  ${body.variant_id ?? null}, ${body.finish_id ?? null}, ${body.colour_id ?? null},
                  ${body.requires_exact}, ${body.sheen ?? null}, ${body.coats ?? null},
                  ${body.notes ?? null}, ${body.state}, ${proposedAt}, ${me})`);
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: existing ? 'plan.spec_line_update' : 'plan.spec_line_create',
        entityType: 'home_plan',
        entityId: planId,
        after: { line_id: lineId, ...fields },
      });
      return lineId;
    });
    const { lines } = await this.list(actor, planId);
    return lines.find((l) => l.id === savedId)!;
  }

  async remove(actor: UserActor, planId: string, lineId: string): Promise<void> {
    await this.on();
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const { role } = await planAccess(tx, me, planId, 'read', true);
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      const [row] = (await tx.execute(sql`
        SELECT state FROM spec_items WHERE id = ${lineId} AND plan_id = ${planId}
           FOR UPDATE`)) as unknown as { state: string }[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.state === 'locked') throw new ApiError('SPEC_LOCKED');
      // W3.02: a line with sample records keeps them (0111 refuses the delete too).
      if (await PlanSamplesService.hasSamples(tx, lineId)) throw new ApiError('SPEC_HAS_SAMPLES');
      await tx.execute(sql`DELETE FROM spec_items WHERE id = ${lineId}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'plan.spec_line_remove',
        entityType: 'home_plan',
        entityId: planId,
        after: { line_id: lineId },
      });
    });
  }

  /** W3.02: lock a line after its approved sample (`SPEC_SAMPLE_REQUIRED` otherwise). */
  async lock(actor: UserActor, planId: string, lineId: string): Promise<SpecificationLine> {
    await this.samples.lock(actor, planId, lineId);
    const { lines } = await this.list(actor, planId);
    return lines.find((l) => l.id === lineId)!;
  }

  // ---------------------------------------------------------------------------------------------
  // Staff: colour codes, always with a source (AC-02).

  private async colour(
    runner: { execute: DbHandle['db']['execute'] },
    id: string,
  ): Promise<SpecColour> {
    const [c] = (await runner.execute(sql`
      SELECT c.id, c.maker_id, m.name AS maker, c.system, c.code, c.name, c.base, c.sheen,
             c.source_kind, c.source_ref
        FROM spec_colours c JOIN catalogue_makers m ON m.id = c.maker_id
       WHERE c.id = ${id}`)) as unknown as SpecColour[];
    if (!c) throw new ApiError('NOT_FOUND');
    return c;
  }

  async colours(q: SpecColourQuery): Promise<SpecColourList> {
    const items = (await this.db.execute(sql`
      SELECT c.id, c.maker_id, m.name AS maker, c.system, c.code, c.name, c.base, c.sheen,
             c.source_kind, c.source_ref
        FROM spec_colours c JOIN catalogue_makers m ON m.id = c.maker_id
       WHERE (${q.maker_id ?? null}::uuid IS NULL OR c.maker_id = ${q.maker_id ?? null}::uuid)
         AND (${q.system ?? null}::text IS NULL OR c.system = ${q.system ?? null}::text)
       ORDER BY m.name, c.system, c.code
       LIMIT 500`)) as unknown as SpecColour[];
    return { items };
  }

  async createColour(staff: StaffActor, body: SpecColourIn, reason: string): Promise<SpecColour> {
    if (colourSourceProblem(body)) throw new ApiError('SPEC_CODE_UNSOURCED');
    return this.db.transaction(async (tx) => {
      const [maker] = (await tx.execute(sql`
        SELECT 1 AS ok FROM catalogue_makers WHERE id = ${body.maker_id}`)) as unknown as {
        ok: number;
      }[];
      if (!maker) throw new ApiError('NOT_FOUND');
      const [row] = (await tx.execute(sql`
        INSERT INTO spec_colours (maker_id, system, code, name, base, sheen, source_kind, source_ref)
        VALUES (${body.maker_id}, ${body.system}, ${body.code}, ${body.name}, ${body.base ?? null},
                ${body.sheen ?? null}, ${body.source_kind!}, ${body.source_ref!.trim()})
        ON CONFLICT (maker_id, system, code) DO NOTHING
        RETURNING id`)) as unknown as { id: string }[];
      if (!row) throw new ApiError('ALREADY_EXISTS');
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'catalogue.colour_create',
        entityType: 'spec_colour',
        entityId: row.id,
        after: { maker_id: body.maker_id, system: body.system, code: body.code },
      });
      return this.colour(tx, row.id);
    });
  }
}
