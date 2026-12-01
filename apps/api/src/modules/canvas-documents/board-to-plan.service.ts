import { Inject, Injectable } from '@nestjs/common';
import {
  HomeRequirements,
  type BoardPlanStartBody,
  type BoardPlanStartResult,
  type PlanScene,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { boardPlanStart } from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { PlansService } from '../plans/plans.service';
import { projectRoleCan } from '../projects/project-access';
import { BoardBriefService } from './board-brief.service';
import { CanvasDocumentsService } from './canvas-documents.service';

const json = <T>(v: unknown): T | null =>
  typeof v === 'string' ? (JSON.parse(v) as T) : (v as T | null);

/**
 * Scenario 2 W2.04: Plan this. An approved board brief starts a plan in the canvas's home project.
 * The pure `boardPlanStart` decides; it never invents a size. Whole home uses the project's plot (its
 * requirement list) or the typed plot and the existing generator; one room is drawn from two typed
 * inside lengths and furnished by the furnish rules with only the pieces the board names. Anything
 * missing comes back as questions and no plan is made. The plan is saved through the ordinary plan
 * create path into the same project, and listed in the project's assets with the canvas and brief.
 */
@Injectable()
export class BoardToPlanService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly briefs: BoardBriefService,
    private readonly docs: CanvasDocumentsService,
    private readonly plans: PlansService,
  ) {}

  async start(
    actor: UserActor,
    documentId: string,
    body: BoardPlanStartBody,
  ): Promise<BoardPlanStartResult> {
    await this.docs.assertOn();
    const { doc, role } = await this.docs.access(this.handle.db, actor.userId, documentId, 'view');
    if (!projectRoleCan(role, 'edit')) throw new ApiError('FORBIDDEN');
    if (!doc.project_id) throw new ApiError('CANVAS_NOT_IN_PROJECT');
    const brief = await this.briefs.get(actor, documentId, body.brief_run_id);
    if (brief.state !== 'approved') throw new ApiError('BRIEF_NOT_APPROVED');

    const [project] = await this.handle.sql<{ requirements: unknown; name: string }[]>`
      SELECT requirements, name FROM home_projects WHERE id = ${doc.project_id} AND deleted_at IS NULL`;
    if (!project) throw new ApiError('NOT_FOUND');
    const req = HomeRequirements.safeParse(json(project.requirements));
    const start = boardPlanStart({
      mode: body.mode,
      name: `${project.name} from the board`.slice(0, 120),
      fields: brief.fields,
      requirements: req.success ? req.data : null,
      ...(body.measurements ? { measurements: body.measurements } : {}),
    });
    if (start.status === 'needs_measurements') return start;

    let scene: PlanScene;
    let placed: string[] = [];
    let leftOut: { words: string; reason: string }[] = [];
    let assumed: string[] = [];
    if (start.status === 'one_room') {
      scene = start.scene;
      placed = start.placed;
      leftOut = start.left_out;
    } else {
      const made = await this.plans.generate(start.brief);
      const first = made.variants[0];
      if (!first) {
        return {
          status: 'needs_measurements',
          missing: [
            {
              field: 'requirements',
              reason:
                made.refused ??
                (made.cannot_fit
                  ? `The rooms do not fit this plot (${made.cannot_fit.cause.replace(/_/g, ' ')}).`
                  : null) ??
                'The rooms do not fit this plot. Check the requirement list, or start with just one room.',
            },
          ],
        };
      }
      scene = first.scene;
      assumed = start.assumed;
    }

    const plan = await this.plans.create(actor, { scene, project_id: doc.project_id });
    const provenance = {
      origin: 'board_to_plan',
      canvas_document_id: documentId,
      brief_run_id: brief.run_id,
      brief_version: brief.version,
      mode: body.mode,
    };
    // Saved versions are frozen (home_plan_versions_frozen); the asset row carries the provenance.
    await this.handle.sql`
      INSERT INTO project_assets (project_id, kind, plan_id, plan_version, title, source_kind, made_with_ai,
                                  provenance, added_by)
      VALUES (${doc.project_id}, 'plan_version', ${plan.id}, 1, ${'Plan from the board'}, 'canvas', false,
              ${JSON.stringify(provenance)}::jsonb, ${actor.userId})
      ON CONFLICT DO NOTHING`;
    return {
      status: 'ready',
      plan_id: plan.id,
      mode: body.mode,
      placed: placed.slice(0, 20),
      left_out: leftOut.slice(0, 20),
      assumed: assumed.slice(0, 30),
    };
  }
}
