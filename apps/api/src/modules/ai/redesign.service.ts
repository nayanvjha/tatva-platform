import { Inject, Injectable } from '@nestjs/common';
import {
  RedesignBudget,
  RedesignKeep,
  RoomAnalysis,
  RoomRedesignRequest,
  redesignInstruction,
  type AiRun,
  type CreateRoomRedesign,
  type RedesignArea,
  type ReviseRoomRedesign,
  type RedesignProducts,
  type RedesignShortlist,
  type RedesignShortlistQuery,
  type RoomRedesign,
  type RoomRedesignList,
} from '@tatva/contracts';
import { stripPii } from '@tatva/ai';
import { type DbHandle } from '@tatva/db';
import type { TransactionSql } from 'postgres';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { AiGatewayService } from './gateway.service';
import { RedesignProductsService, type PreparedProducts } from './redesign-products.service';
import { RedesignVersionsService } from './redesign-versions.service';
import { AiRunsService } from './runs.service';

/** Room types a design project may have (`room_type` enum); anything else is `other`. */
const ROOM_TYPES = new Set([
  'living',
  'bedroom',
  'master_bedroom',
  'kids_bedroom',
  'kitchen',
  'dining',
  'bathroom',
  'balcony',
  'study',
  'pooja',
  'foyer',
  'utility',
]);

interface RedesignRow {
  run_id: string;
  project_id: string;
  project_title: string;
  base_version: number;
  set_id: string | null;
  source_file_id: string;
  parent_run_id: string | null;
  request: unknown;
  saved_file_id: string | null;
  saved_at: Date | null;
  created_at: Date;
}

interface Choices {
  description: string;
  style_id: string | null;
  budget: RedesignBudget | null;
  keep: RedesignKeep[];
  area: RedesignArea | null;
  variations: number;
}

/**
 * EC-009 AI room redesign (home design ecosystem Prompt 009). Every redesign is a `room_redesign`
 * run on the existing gateway (consent, quota, dedupe, one active run, the "not set up" answer) and
 * J-30 (one image call per variation, retries, timeouts, cancellation, usage and cost), so nothing
 * here talks to a provider. What this adds: the instruction built from fixed sentences, the tie to
 * a design project and its version (D-EC-0901), revisions as child runs, and the kept variation.
 */
@Injectable()
export class RoomRedesignService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
    private readonly versions: RedesignVersionsService,
    private readonly products: RedesignProductsService,
  ) {}

  async create(
    actor: UserActor,
    body: CreateRoomRedesign,
  ): Promise<{ redesign: RoomRedesign; replayed: boolean }> {
    await this.features.assertOn('ai_redesign');
    // The gateway's refusals (switched off, consent, not set up) come before anything is written.
    await this.gateway.preflight(actor, 'room_redesign');
    const set = await this.ownSet(actor.userId, body.set_id);
    const choices = await this.choices(body, null);
    // EC-010: the chosen catalogue products, checked before anything is written.
    const products = await this.products.prepare({
      productIds: body.product_ids ?? [],
      match: this.products.settingsFor({
        roomType: set.roomType === 'other' ? null : set.roomType,
        room: body.room,
        budget: choices.budget,
        keep: choices.keep,
        colour: body.colour,
        material: body.material,
        maxWidthMm: body.max_width_mm,
      }),
    });
    const project = await this.project(actor.userId, body.project_id, set.roomType);
    return this.start(actor, {
      choices,
      inputFileIds: set.fileIds,
      setId: set.id,
      project,
      parentRunId: null,
      products,
    });
  }

  /** EC-010 `GET /rooms/redesigns/shortlist`: products for a saved room before generating. */
  async shortlist(actor: UserActor, q: RedesignShortlistQuery): Promise<RedesignShortlist> {
    await this.features.assertOn('ai_redesign');
    const set = await this.ownSet(actor.userId, q.set_id);
    return this.products.shortlist({
      roomType: set.roomType === 'other' ? null : set.roomType,
      room: q.room,
      styleId: q.style_id,
      budget: q.budget,
      keepFurniture: q.keep_furniture,
      colour: q.colour,
      material: q.material,
      maxWidthMm: q.max_width_mm,
    });
  }

  /** EC-010 `GET /rooms/redesigns/{runId}/products` (EC-R-09), for the member's own redesign. */
  async productsOf(actor: UserActor, runId: string): Promise<RedesignProducts> {
    await this.features.assertOn('ai_redesign');
    await this.row(actor.userId, runId);
    return this.products.products(runId);
  }

  async revise(
    actor: UserActor,
    runId: string,
    body: ReviseRoomRedesign,
  ): Promise<{ redesign: RoomRedesign; replayed: boolean }> {
    await this.features.assertOn('ai_redesign');
    await this.gateway.preflight(actor, 'room_redesign');
    const parent = await this.row(actor.userId, runId);
    const run = await this.runs.get(actor, runId);
    if (!run.outputs.some((o) => o.file_id === body.from_file_id)) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.from_file_id', rule: 'not_a_variation_of_this_redesign' }],
      });
    }
    const choices = await this.choices(body, body.area ?? null);
    // EC-010: the earlier redesign's products carry over unless new ones are given.
    const earlier = await this.products.ofRun(runId);
    const products =
      earlier || body.product_ids !== undefined
        ? await this.products.prepare({
            productIds: body.product_ids ?? earlier?.productIds ?? [],
            asked: body.product_ids !== undefined,
            match:
              earlier?.match ??
              this.products.settingsFor({
                roomType: null,
                budget: choices.budget,
                keep: choices.keep,
              }),
          })
        : null;
    const [project] = await this.db.sql<{ id: string; current_version: number }[]>`
      SELECT id, current_version FROM design_projects
       WHERE id = ${parent.project_id} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`;
    if (!project) throw new ApiError('NOT_FOUND');
    return this.start(actor, {
      choices,
      inputFileIds: [body.from_file_id],
      setId: parent.set_id,
      project: { id: project.id, version: Number(project.current_version), created: false },
      parentRunId: runId,
      products,
    });
  }

  async list(actor: UserActor, projectId?: string): Promise<RoomRedesignList> {
    await this.features.assertOn('ai_redesign');
    const rows = await this.db.sql<RedesignRow[]>`
      SELECT r.run_id, r.project_id, p.title AS project_title, r.base_version, r.set_id,
             r.source_file_id, a.parent_run_id, r.request, r.saved_file_id, r.saved_at, r.created_at
        FROM room_redesigns r
        JOIN design_projects p ON p.id = r.project_id AND p.deleted_at IS NULL
        JOIN ai_runs a ON a.id = r.run_id AND a.deleted_at IS NULL
       WHERE r.user_id = ${actor.userId}
         AND (${projectId ?? null}::uuid IS NULL OR r.project_id = ${projectId ?? null}::uuid)
       ORDER BY r.created_at DESC
       LIMIT 50`;
    return { items: await Promise.all(rows.map((r) => this.toRedesign(actor, r))) };
  }

  async get(actor: UserActor, runId: string): Promise<RoomRedesign> {
    await this.features.assertOn('ai_redesign');
    return this.toRedesign(actor, await this.row(actor.userId, runId));
  }

  /**
   * Keeps one variation in the project (D-EC-0906, changed by EC-011 D-EC-1101): it is marked kept on
   * the run, recorded on the redesign as the latest kept, and added to the project's version
   * timeline as the current version. Keeping another adds another version; nothing is replaced.
   */
  async save(actor: UserActor, runId: string, fileId: string): Promise<RoomRedesign> {
    await this.features.assertOn('ai_redesign');
    await this.keep(actor, runId, fileId);
    return this.get(actor, runId);
  }

  /**
   * ARD 03C: the keep step itself (no flag check), shared by `save` and the workspace's
   * `POST /workspace/projects/:id/versions/:versionId/keep`, which checks `ai_workspace` instead.
   */
  async keep(
    actor: UserActor,
    runId: string,
    fileId: string,
    /** ARD 07: work that must commit with the keep (the workspace preference memory). */
    after?: (tx: TransactionSql) => Promise<void>,
  ): Promise<void> {
    const row = await this.row(actor.userId, runId);
    const run = await this.runs.get(actor, runId);
    const output = run.outputs.find((o) => o.file_id === fileId);
    if (!output) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.file_id', rule: 'not_a_variation_of_this_redesign' }],
      });
    }
    await this.db.sql.begin(async (tx) => {
      await tx`
        UPDATE room_redesigns SET saved_file_id = ${fileId}, saved_at = now()
         WHERE run_id = ${runId} AND user_id = ${actor.userId}`;
      await tx`UPDATE ai_run_outputs SET kept = true WHERE id = ${output.id}`;
      const source = await this.versions.byFile(tx, row.project_id, row.source_file_id);
      await this.versions.add(tx, {
        projectId: row.project_id,
        userId: actor.userId,
        kind: 'ai_redesign',
        fileId,
        originalFileId: source?.original_file_id ?? (await this.rootPhoto(tx, runId)),
        madeWithAi: true,
        runId,
        sourceVersionId: source?.id ?? null,
        makeCurrent: true,
      });
      if (after) await after(tx);
    });
  }

  /**
   * ARD 03C: a workspace generation. The same path as `create` (the gateway run, the
   * `room_redesigns` row, the `original` version, no products), with the instruction already built
   * by the workspace bridge (compiler version 1) and the run's nonce, seed and spec. The public
   * `CreateRoomRedesign` contract is unchanged. The member's saved room is checked here as in
   * `create`.
   */
  async startForWorkspace(
    actor: UserActor,
    input: {
      projectId: string;
      setId: string;
      /** Compiler 1 (03C bridge): the built instruction. Absent for compiler 2 (ARD 06). */
      instruction?: string;
      /** ARD 06: compiler 2 runs store the controls; the worker compiles and makes the spec. */
      workspaceParams?: Record<string, unknown>;
      promptVersion?: string;
      choices: {
        description: string;
        style_id: string | null;
        style_name: string | null;
        budget: RedesignBudget | null;
        keep: RedesignKeep[];
      };
      concepts: number;
      specId?: string;
      nonce: string;
      seed: number | null;
      instructionHash?: string;
      /** ARD 08: member references sent as pictures (checked by the gateway's member path). */
      memberReferences?: { file_id: string; role: string }[];
      /**
       * T2 lock elements: the pictures sent instead of the saved room's (the locked version's
       * picture). The set is still the member's and is still checked; the gateway checks the files.
       */
      inputFileIds?: string[];
    },
  ): Promise<{ redesign: RoomRedesign; replayed: boolean }> {
    const set = await this.ownSet(actor.userId, input.setId);
    const [project] = await this.db.sql<{ id: string; current_version: number }[]>`
      SELECT id, current_version FROM design_projects
       WHERE id = ${input.projectId} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`;
    if (!project) throw new ApiError('NOT_FOUND');
    return this.start(actor, {
      choices: {
        ...input.choices,
        // The stored request is for display (500 characters); the full text is in the spec.
        description: input.choices.description.slice(0, 500),
        area: null,
        variations: input.concepts,
      },
      inputFileIds: input.inputFileIds?.length ? input.inputFileIds : set.fileIds,
      setId: set.id,
      project: { id: project.id, version: Number(project.current_version), created: false },
      parentRunId: null,
      products: null,
      prebuilt: {
        instruction: input.instruction,
        workspaceParams: input.workspaceParams,
        promptVersion: input.promptVersion,
        specId: input.specId,
        nonce: input.nonce,
        seed: input.seed,
        instructionHash: input.instructionHash,
        memberReferences: input.memberReferences,
      },
    });
  }

  // -------------------------------------------------------------------------------------------

  private async start(
    actor: UserActor,
    input: {
      choices: Choices & { style_name: string | null };
      inputFileIds: string[];
      setId: string | null;
      project: { id: string; version: number; created: boolean };
      parentRunId: string | null;
      products: PreparedProducts | null;
      /** ARD 03C: a workspace generation brings its instruction and run fields. */
      prebuilt?: {
        instruction?: string;
        workspaceParams?: Record<string, unknown>;
        promptVersion?: string;
        specId?: string;
        nonce: string;
        seed: number | null;
        instructionHash?: string;
        memberReferences?: { file_id: string; role: string }[];
      };
    },
  ): Promise<{ redesign: RoomRedesign; replayed: boolean }> {
    const { choices, project, products, prebuilt } = input;
    const request = RoomRedesignRequest.parse(choices);
    const refs = products?.referenceFileIds ?? [];
    // Four images at most: the room's main view, the product photos, then other views (D-EC-1003).
    const inputFileIds = input.inputFileIds.slice(0, Math.max(1, 4 - refs.length));
    let created: { runId: string; replayed: boolean };
    try {
      created = await this.gateway.createRun(actor, {
        capability: 'room_redesign',
        inputFileIds,
        ...(refs.length ? { referenceFileIds: refs } : {}),
        parentRunId: input.parentRunId ?? undefined,
        params: {
          concepts: choices.variations,
          // ARD 06: a compiler 2 workspace run carries its controls, not an instruction.
          ...(prebuilt?.workspaceParams
            ? prebuilt.workspaceParams
            : {
                instruction:
                  prebuilt?.instruction ??
                  redesignInstruction({
                    ...choices,
                    products: products?.referenceCategories ?? [],
                  }),
              }),
          project_id: project.id,
          // J-30 passes `params.seed` to the adapter (dropped with a note where unsupported, 03B).
          // The port takes 0 to 2^31 - 1; a longer workspace seed (up to 15 digits) is folded into
          // that range the same way every time, and `ai_runs.seed` keeps the number as typed.
          ...(prebuilt && prebuilt.seed !== null ? { seed: prebuilt.seed % 2_147_483_648 } : {}),
        },
        ...(prebuilt
          ? {
              nonce: prebuilt.nonce,
              seed: prebuilt.seed,
              ...(prebuilt.specId ? { specId: prebuilt.specId } : {}),
              ...(prebuilt.instructionHash ? { instructionHash: prebuilt.instructionHash } : {}),
              ...(prebuilt.promptVersion ? { promptVersion: prebuilt.promptVersion } : {}),
              ...(prebuilt.memberReferences?.length
                ? {
                    memberReferences: prebuilt.memberReferences,
                    memberReferencesProjectId: project.id,
                  }
                : {}),
            }
          : {}),
      });
    } catch (err) {
      if (project.created) await this.dropProject(project.id);
      throw err;
    }
    const inserted = await this.db.sql<{ run_id: string }[]>`
      INSERT INTO room_redesigns (run_id, user_id, project_id, base_version, set_id, source_file_id, request)
      VALUES (${created.runId}, ${actor.userId}, ${project.id}, ${project.version}, ${input.setId},
              ${inputFileIds[0]!}, ${JSON.stringify(request)}::jsonb)
      ON CONFLICT (run_id) DO NOTHING
      RETURNING run_id`;
    // A replayed run already has its redesign row (and project); a project made for it goes.
    if (inserted.length === 0 && project.created) await this.dropProject(project.id);
    if (products) await this.products.record(created.runId, products);
    // EC-011: the person's own photo is kept as the first version (D-EC-1101).
    if (inserted.length > 0 && !input.parentRunId) {
      const photo = inputFileIds[0]!;
      await this.db.sql.begin((tx) =>
        this.versions.add(tx, {
          projectId: project.id,
          userId: actor.userId,
          kind: 'original',
          fileId: photo,
          originalFileId: photo,
          madeWithAi: false,
          runId: null,
          sourceVersionId: null,
          ifNoCurrent: true,
        }),
      );
    }
    return {
      redesign: await this.toRedesign(actor, await this.row(actor.userId, created.runId)),
      replayed: created.replayed,
    };
  }

  private async dropProject(id: string): Promise<void> {
    await this.db.sql`
      DELETE FROM design_projects p WHERE p.id = ${id}
         AND NOT EXISTS (SELECT 1 FROM room_redesigns r WHERE r.project_id = p.id)
         AND NOT EXISTS (SELECT 1 FROM design_versions v WHERE v.project_id = p.id)
         AND NOT EXISTS (SELECT 1 FROM redesign_versions v WHERE v.project_id = p.id)`;
  }

  /** The person's photo a redesign chain started from: the first redesign's edited photo. */
  private async rootPhoto(tx: TransactionSql, runId: string): Promise<string> {
    const [root] = await tx<{ source_file_id: string }[]>`
      WITH RECURSIVE chain AS (
        SELECT a.id, a.parent_run_id, 0 AS depth FROM ai_runs a WHERE a.id = ${runId}
        UNION ALL
        SELECT a.id, a.parent_run_id, c.depth + 1 FROM ai_runs a JOIN chain c ON a.id = c.parent_run_id
         WHERE c.depth < 50
      )
      SELECT r.source_file_id FROM chain c JOIN room_redesigns r ON r.run_id = c.id
       ORDER BY c.depth DESC LIMIT 1`;
    return root!.source_file_id;
  }

  /** The member's saved room: main view first, then the other views (EC-008, D-EC-0807). */
  private async ownSet(
    userId: string,
    setId: string,
  ): Promise<{ id: string; fileIds: string[]; roomType: string }> {
    await this.features.assertOn('room_upload');
    const [set] = await this.db.sql<{ id: string; reading_run_id: string | null }[]>`
      SELECT id, reading_run_id FROM room_photo_sets
       WHERE id = ${setId} AND user_id = ${userId} AND deleted_at IS NULL`;
    if (!set) throw new ApiError('NOT_FOUND');
    const files = await this.db.sql<{ file_id: string }[]>`
      SELECT sf.file_id FROM room_photo_set_files sf
        JOIN files f ON f.id = sf.file_id AND f.deleted_at IS NULL
       WHERE sf.set_id = ${setId}
       ORDER BY sf.is_main DESC, sf.position`;
    if (files.length === 0) throw new ApiError('NOT_FOUND');
    let roomType = 'other';
    if (set.reading_run_id) {
      const [reading] = await this.db.sql<{ output: unknown }[]>`
        SELECT output FROM ai_runs WHERE id = ${set.reading_run_id} AND status = 'done'`;
      const parsed = RoomAnalysis.safeParse(reading?.output);
      const type = parsed.success ? parsed.data.room_type : null;
      if (type && ROOM_TYPES.has(type)) roomType = type;
    }
    // The model edits the main view; the other views go with it as reference (at most 4 images).
    return { id: set.id, fileIds: files.slice(0, 4).map((f) => f.file_id), roomType };
  }

  /** An existing project of the member, or a new one at version 0 (D-EC-0901). */
  private async project(
    userId: string,
    projectId: string | undefined,
    roomType: string,
  ): Promise<{ id: string; version: number; created: boolean }> {
    if (projectId) {
      const [p] = await this.db.sql<{ id: string; current_version: number }[]>`
        SELECT id, current_version FROM design_projects
         WHERE id = ${projectId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
      if (!p) throw new ApiError('NOT_FOUND');
      return { id: p.id, version: Number(p.current_version), created: false };
    }
    const [p] = await this.db.sql<{ id: string }[]>`
      INSERT INTO design_projects (owner_user_id, title, room_type)
      VALUES (${userId}, 'Room redesign', ${roomType}::room_type)
      RETURNING id`;
    return { id: p!.id, version: 0, created: true };
  }

  private async choices(
    body: {
      description?: string;
      style_id?: string;
      budget?: RedesignBudget;
      keep?: RedesignKeep[];
      variations?: number;
    },
    area: RedesignArea | null,
  ): Promise<Choices & { style_name: string | null }> {
    let styleName: string | null = null;
    if (body.style_id) {
      const [style] = await this.db.sql<{ name: string }[]>`
        SELECT name FROM styles WHERE id = ${body.style_id} AND status = 'active'`;
      if (!style) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.style_id', rule: 'unknown_style' }],
        });
      }
      styleName = style.name;
    }
    return {
      // Stored with the redesign and sent to the model, so personal details go first (as the gateway).
      description: stripPii(body.description ?? '').text,
      style_id: body.style_id ?? null,
      style_name: styleName,
      budget: body.budget ?? null,
      keep: body.keep ?? [],
      area,
      variations: body.variations ?? 1,
    };
  }

  private async row(userId: string, runId: string): Promise<RedesignRow> {
    const [row] = await this.db.sql<RedesignRow[]>`
      SELECT r.run_id, r.project_id, p.title AS project_title, r.base_version, r.set_id,
             r.source_file_id, a.parent_run_id, r.request, r.saved_file_id, r.saved_at, r.created_at
        FROM room_redesigns r
        JOIN design_projects p ON p.id = r.project_id AND p.deleted_at IS NULL
        JOIN ai_runs a ON a.id = r.run_id AND a.deleted_at IS NULL
       WHERE r.run_id = ${runId} AND r.user_id = ${userId}`;
    if (!row) throw new ApiError('AI_RUN_NOT_FOUND');
    return row;
  }

  private async toRedesign(actor: UserActor, r: RedesignRow): Promise<RoomRedesign> {
    const run: AiRun = await this.runs.get(actor, r.run_id);
    return {
      run,
      project_id: r.project_id,
      project_title: r.project_title,
      base_version: Number(r.base_version),
      set_id: r.set_id,
      source_file_id: r.source_file_id,
      parent_run_id: r.parent_run_id,
      request: RoomRedesignRequest.parse(r.request),
      saved_file_id: r.saved_file_id,
      saved_at: r.saved_at ? new Date(r.saved_at).toISOString() : null,
      created_at: new Date(r.created_at).toISOString(),
    };
  }
}
