import { Inject, Injectable } from '@nestjs/common';
import {
  CreateDesignSpecExport,
  DesignSpecQuery,
  GenerationSpec,
  REDESIGN_EXPORT_URL_TTL_SECONDS,
  toRoomType,
  type DesignSceneAny,
  type DesignSpec,
  type DesignSpecExport,
  type DesignSpecKnowledgeNote,
  type RoomType,
} from '@tatva/contracts';
import { searchKnowledge, type DbHandle } from '@tatva/db';
import {
  buildDesignSpec,
  designSpecMaterialNames,
  specMaterialKey,
  type DesignSpecConceptInput,
  type DesignSpecInput,
  type DesignSpecProductInput,
  type DesignSpecRoomInput,
} from '@tatva/design';
import { REDESIGN_EXPORT_JOB, type RedesignExportData, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { currentRequestId } from '../../common/request-context';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB, EXPORT_JOBS, STORAGE } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { ConceptProductsService } from './concept-products';
import { ownProject, type ProjectRow } from './workspace-sql';

/** jsonb read through the raw client may arrive as text; this reads both. */
function json<T>(v: unknown): T | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

interface ConceptRow {
  id: string;
  concept_label: string | null;
  variant_index: number;
  spec: unknown;
}

interface RoomRow {
  id: string;
  title: string;
  source_output_id: string | null;
  scene: unknown;
}

interface ExportRow {
  id: string;
  project_id: string;
  status: DesignSpecExport['status'];
  stage: DesignSpecExport['stage'];
  byte_size: number | null;
  failure_reason: DesignSpecExport['failure_reason'];
  created_at: Date | string;
  storage_key: string | null;
  title: string;
}

/** At most this many knowledge lookups per spec (one per material name). */
const KNOWLEDGE_LOOKUPS = 6;

/** "Living room, design specification, Tatva.pdf", safe for a phone's file system. */
export function designSpecFileName(title: string): string {
  const safe = [...title]
    .map((ch) => (ch.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return `${safe || 'Room design'}, design specification, Tatva.pdf`;
}

/**
 * AI3-08: the dimensioned design specification of one workspace project and its PDF. Code only:
 * no Tatva AI call, no price, nothing stored but the export row.
 *
 * Which concept and room (fixed rule, the route takes no id):
 * 1. the concept of the project's current version (the one the member kept or is working on), and
 *    the newest room made from that concept;
 * 2. else the newest room made from this project, and the concept it was made from;
 * 3. else the newest concept made in this project.
 */
@Injectable()
export class WorkspaceSpecService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly products: ConceptProductsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(EXPORT_JOBS) private readonly jobs: Queue,
  ) {}

  /** 404 while `design_spec` (which needs `ai_workspace`) is off, or for a foreign project. */
  private async own(actor: UserActor, projectId: string): Promise<ProjectRow> {
    await this.features.assertOn('design_spec');
    const row = await ownProject(this.db.sql, actor.userId, projectId);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  /** `GET /workspace/projects/:id/spec`. Order: flag (404), owner (404), query (400). */
  async spec(actor: UserActor, projectId: string, rawQuery: unknown): Promise<DesignSpec> {
    const row = await this.own(actor, projectId);
    new ZodPipe(DesignSpecQuery).transform(rawQuery ?? {});
    return this.build(actor.userId, row);
  }

  async build(userId: string, project: ProjectRow): Promise<DesignSpec> {
    const { concept, room } = await this.pick(userId, project);
    const products = concept ? await this.matches(concept) : [];
    const input: DesignSpecInput = { projectId: project.id, concept, room, products };
    const knowledge = await this.knowledge(designSpecMaterialNames(input));
    return buildDesignSpec({ ...input, knowledge });
  }

  /**
   * AI3-10: the room the spec reads (same fixed rule), with its current version, for the
   * engineering checks. Null when the project has no room yet.
   */
  async specRoom(
    userId: string,
    project: ProjectRow,
  ): Promise<{
    designProjectId: string;
    title: string;
    version: number;
    scene: DesignSceneAny;
  } | null> {
    const { room } = await this.pick(userId, project);
    if (!room) return null;
    const [row] = await this.db.sql<{ current_version: number }[]>`
      SELECT current_version FROM design_projects
       WHERE id = ${room.designProjectId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
    if (!row) return null;
    return {
      designProjectId: room.designProjectId,
      title: room.title,
      version: Number(row.current_version),
      scene: room.scene,
    };
  }

  private async pick(
    userId: string,
    project: ProjectRow,
  ): Promise<{ concept: DesignSpecConceptInput | null; room: DesignSpecRoomInput | null }> {
    const current = project.current_version_id
      ? await this.versionConcept(userId, project.id, project.current_version_id)
      : null;
    if (current) {
      return {
        concept: this.concept(current, project),
        room: await this.room(userId, project.id, current.id),
      };
    }
    const room = await this.room(userId, project.id, null);
    const fromRoom = room?.source_output_id
      ? await this.output(userId, project.id, room.source_output_id)
      : null;
    const row = fromRoom ?? (room ? null : await this.newestOutput(userId, project.id));
    return {
      concept: row ? this.concept(row, project) : null,
      room: room ? this.roomInput(room) : null,
    };
  }

  private concept(row: ConceptRow, project: ProjectRow): DesignSpecConceptInput {
    const parsed = GenerationSpec.safeParse(json(row.spec));
    const spec = parsed.success ? parsed.data : null;
    const index = Number(row.variant_index) || 0;
    const directions = spec?.directions ?? [];
    const direction = directions.find((d) => d.index === index + 1) ?? directions[index] ?? null;
    const workspaceRoom = spec?.room_type ?? null;
    const roomType: RoomType | null =
      workspaceRoom && workspaceRoom !== 'auto'
        ? toRoomType(workspaceRoom)
        : ((project.room_type as RoomType | null) ?? null);
    return { outputId: row.id, label: row.concept_label, direction, spec, roomType };
  }

  private roomInput(row: RoomRow): DesignSpecRoomInput | null {
    const scene = json<DesignSceneAny>(row.scene);
    return scene ? { designProjectId: row.id, title: row.title, scene } : null;
  }

  private async room(
    userId: string,
    projectId: string,
    outputId: string | null,
  ): Promise<(RoomRow & DesignSpecRoomInput) | null> {
    const [row] = await this.db.sql<RoomRow[]>`
      SELECT p.id, p.title, p.source_output_id, v.scene
        FROM design_projects p
        JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version
       WHERE p.source_workspace_project_id = ${projectId} AND p.owner_user_id = ${userId}
         AND p.kind = 'design' AND p.deleted_at IS NULL
         AND (${outputId}::uuid IS NULL OR p.source_output_id = ${outputId}::uuid)
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1`;
    if (!row) return null;
    const input = this.roomInput(row);
    return input ? { ...row, ...input } : null;
  }

  /** The concept output behind a redesign version of this project (same run, same image). */
  private async versionConcept(
    userId: string,
    projectId: string,
    versionId: string,
  ): Promise<ConceptRow | null> {
    const [row] = await this.db.sql<ConceptRow[]>`
      SELECT o.id, o.concept_label, o.variant_index, s.spec
        FROM redesign_versions v
        JOIN ai_run_outputs o ON o.run_id = v.run_id AND o.file_id = v.file_id
        JOIN room_redesigns r ON r.run_id = o.run_id
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL
        LEFT JOIN workspace_specs s ON s.id = a.spec_id
       WHERE v.id = ${versionId} AND v.project_id = ${projectId}
         AND r.project_id = ${projectId} AND r.user_id = ${userId}
       LIMIT 1`;
    return row ?? null;
  }

  private async output(
    userId: string,
    projectId: string,
    outputId: string,
  ): Promise<ConceptRow | null> {
    const [row] = await this.db.sql<ConceptRow[]>`
      SELECT o.id, o.concept_label, o.variant_index, s.spec
        FROM ai_run_outputs o
        JOIN room_redesigns r ON r.run_id = o.run_id
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL
        LEFT JOIN workspace_specs s ON s.id = a.spec_id
       WHERE o.id = ${outputId} AND r.project_id = ${projectId} AND r.user_id = ${userId}`;
    return row ?? null;
  }

  private async newestOutput(userId: string, projectId: string): Promise<ConceptRow | null> {
    const [row] = await this.db.sql<ConceptRow[]>`
      SELECT o.id, o.concept_label, o.variant_index, s.spec
        FROM ai_run_outputs o
        JOIN room_redesigns r ON r.run_id = o.run_id
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL
        LEFT JOIN workspace_specs s ON s.id = a.spec_id
       WHERE r.project_id = ${projectId} AND r.user_id = ${userId} AND o.file_id IS NOT NULL
       ORDER BY a.created_at DESC, o.variant_index, o.id
       LIMIT 1`;
    return row ?? null;
  }

  /** RR-7's catalogue matches for the concept (empty while the catalogue switches are off). */
  private async matches(concept: DesignSpecConceptInput): Promise<DesignSpecProductInput[]> {
    const found = await this.products.similar({
      room: concept.roomType,
      direction: concept.direction,
      styleSlug: concept.spec?.style_slug ?? null,
    });
    return found.map((p) => ({
      id: p.product.id,
      name: p.product.name,
      brand: p.product.brand,
      category: p.product.category,
      size: p.product.size,
      size_count: p.product.size_count,
    }));
  }

  /**
   * One reviewed knowledge note per material name, only when the note is plainly about it (its
   * title or materials name it), so a loose text match never attaches a wrong fact.
   */
  private async knowledge(names: readonly string[]): Promise<Map<string, DesignSpecKnowledgeNote>> {
    const out = new Map<string, DesignSpecKnowledgeNote>();
    for (const name of [...new Set(names.map(specMaterialKey))].slice(0, KNOWLEDGE_LOOKUPS)) {
      const hits = await searchKnowledge(this.db.sql, { text: name, limit: 3 });
      const hit = hits.find(
        (h) =>
          h.title.toLowerCase().includes(name) ||
          h.materials.some((m) => m.toLowerCase().replace(/[_-]+/g, ' ') === name),
      );
      if (hit) {
        out.set(name, {
          knowledge_id: hit.id,
          title: hit.title.slice(0, 200),
          text: hit.body.slice(0, 240),
        });
      }
    }
    return out;
  }

  // ---- PDF export (J-41, kind spec_pdf) ----------------------------------------------------------

  /**
   * `POST /workspace/projects/:id/spec/exports`. Order: flag (404), owner (404), body (400), a
   * version to hang the row on (409 `INVALID_STATE` before any). The spec is built now and stored
   * on the row, so the PDF prints what the member saw. One active spec PDF per version: a second
   * request returns it with 200.
   */
  async createExport(
    actor: UserActor,
    projectId: string,
    body: unknown,
  ): Promise<{ status: number; body: DesignSpecExport }> {
    const project = await this.own(actor, projectId);
    new ZodPipe(CreateDesignSpecExport).transform(body ?? {});
    const spec = await this.build(actor.userId, project);
    const created = await this.db.sql.begin(async (tx) => {
      // The version row is locked, so two presses at once give one export (as J-41's image route).
      const [version] = await tx<{ id: string }[]>`
        SELECT v.id FROM redesign_versions v
         WHERE v.project_id = ${project.id}
         ORDER BY (v.id = ${project.current_version_id}::uuid) DESC NULLS LAST, v.number DESC
         LIMIT 1
           FOR UPDATE OF v`;
      if (!version) throw new ApiError('INVALID_STATE', { reason: 'no_version' });
      const [active] = await tx<{ id: string }[]>`
        SELECT id FROM redesign_exports
         WHERE version_id = ${version.id} AND kind = 'spec_pdf' AND status IN ('queued', 'preparing')`;
      if (active) return { id: active.id, fresh: false };
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO redesign_exports (version_id, project_id, requested_by_user_id, kind, spec)
        VALUES (${version.id}, ${project.id}, ${actor.userId}, 'spec_pdf', ${JSON.stringify(spec)}::jsonb)
        RETURNING id`;
      return { id: row!.id, fresh: true };
    });
    if (created.fresh) {
      const requestId = currentRequestId();
      const data: RedesignExportData = {
        export_id: created.id,
        ...(requestId ? { request_id: requestId } : {}),
      };
      await this.jobs.add(REDESIGN_EXPORT_JOB, data, { jobId: `j41-${created.id}` });
    }
    return {
      status: created.fresh ? 201 : 200,
      body: await this.view(await this.exportRow(actor.userId, project.id, created.id)),
    };
  }

  /** `GET /workspace/projects/:id/spec/exports/:exportId`: a fresh signed link while ready. */
  async getExport(
    actor: UserActor,
    projectId: string,
    exportId: string,
  ): Promise<DesignSpecExport> {
    const project = await this.own(actor, projectId);
    return this.view(await this.exportRow(actor.userId, project.id, exportId));
  }

  private async exportRow(userId: string, projectId: string, exportId: string): Promise<ExportRow> {
    const [row] = await this.db.sql<ExportRow[]>`
      SELECT e.id, e.project_id, e.status, e.stage, e.byte_size, e.failure_reason, e.created_at,
             f.storage_key, p.title
        FROM redesign_exports e
        JOIN design_projects p ON p.id = e.project_id AND p.deleted_at IS NULL
                              AND p.owner_user_id = ${userId}
        LEFT JOIN files f ON f.id = e.file_id AND f.deleted_at IS NULL
       WHERE e.id = ${exportId} AND e.project_id = ${projectId}
         AND e.requested_by_user_id = ${userId} AND e.kind = 'spec_pdf'`;
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async view(row: ExportRow): Promise<DesignSpecExport> {
    let url: string | null = null;
    let expires: string | null = null;
    if (row.status === 'ready' && row.storage_key) {
      const signed = await this.storage.signedRead(
        row.storage_key,
        'application/pdf',
        REDESIGN_EXPORT_URL_TTL_SECONDS,
      );
      url = signed.url;
      expires = signed.expiresAt.toISOString();
    }
    return {
      id: row.id,
      project_id: row.project_id,
      kind: 'spec_pdf',
      status: row.status,
      stage: row.stage,
      byte_size: row.byte_size,
      file_name: designSpecFileName(row.title),
      url,
      url_expires_at: expires,
      failure_reason: row.failure_reason,
      created_at: new Date(row.created_at).toISOString(),
    };
  }
}
