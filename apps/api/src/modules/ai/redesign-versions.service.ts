import { Inject, Injectable } from '@nestjs/common';
import type {
  DuplicateRedesignVersion,
  RedesignVersion,
  RedesignVersionKind,
  RedesignVersionList,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import type { TransactionSql } from 'postgres';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';

interface VersionRow {
  id: string;
  project_id: string;
  number: number;
  kind: RedesignVersionKind;
  file_id: string;
  original_file_id: string;
  made_with_ai: boolean;
  run_id: string | null;
  source_version_id: string | null;
  note: string | null;
  label: string | null;
  created_at: Date;
}

/**
 * EC-011 versions of a room redesign (home design ecosystem Prompt 011, spec EC-R-10). The timeline
 * only grows: the person's photo, every kept variation, and copies (D-EC-1101). Restore moves the
 * project's current pointer and checks the caller saw the pointer as it is (D-EC-1102), duplicate
 * starts a new project (D-EC-1103), and the note is the one thing that changes on a version.
 */
@Injectable()
export class RedesignVersionsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
  ) {}

  async list(actor: UserActor, projectId: string): Promise<RedesignVersionList> {
    await this.features.assertOn('ai_redesign');
    return this.timeline(actor.userId, projectId);
  }

  async restore(
    actor: UserActor,
    versionId: string,
    expectedCurrent: string | null,
  ): Promise<RedesignVersionList> {
    await this.features.assertOn('ai_redesign');
    const version = await this.own(actor.userId, versionId);
    await this.db.sql.begin(async (tx) => {
      const [p] = await tx<{ current: string | null }[]>`
        SELECT current_redesign_version_id AS current FROM design_projects
         WHERE id = ${version.project_id} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL
           FOR UPDATE`;
      if (!p) throw new ApiError('NOT_FOUND');
      if (p.current !== expectedCurrent) {
        throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version_id: p.current });
      }
      await tx`
        UPDATE design_projects SET current_redesign_version_id = ${version.id}, updated_at = now()
         WHERE id = ${version.project_id}`;
    });
    return this.timeline(actor.userId, version.project_id);
  }

  /** The note and (ARD 10) the label; an empty value clears it, an absent key keeps it. */
  async note(
    actor: UserActor,
    versionId: string,
    patch: { note?: string; label?: string },
  ): Promise<RedesignVersion> {
    await this.features.assertOn('ai_redesign');
    const version = await this.own(actor.userId, versionId);
    if (patch.note !== undefined) {
      await this.db.sql`
        UPDATE redesign_versions SET note = ${patch.note === '' ? null : patch.note}, note_updated_at = now()
         WHERE id = ${version.id}`;
    }
    if (patch.label !== undefined) {
      await this.db.sql`
        UPDATE redesign_versions SET label = ${patch.label === '' ? null : patch.label}
         WHERE id = ${version.id}`;
    }
    const list = await this.timeline(actor.userId, version.project_id);
    return list.items.find((v) => v.id === version.id)!;
  }

  /** A new project whose first version is a copy of this one (with the same "before" photo). */
  async duplicate(
    actor: UserActor,
    versionId: string,
    body: DuplicateRedesignVersion,
  ): Promise<RedesignVersionList> {
    await this.features.assertOn('ai_redesign');
    const version = await this.own(actor.userId, versionId);
    if (body.same_project) {
      // ARD 10 Branch: a copy in the same project, its parent the version, made current.
      await this.db.sql.begin(async (tx) => {
        await tx`SELECT id FROM design_projects WHERE id = ${version.project_id} FOR UPDATE`;
        await this.add(tx, {
          projectId: version.project_id,
          userId: actor.userId,
          kind: 'copy',
          fileId: version.file_id,
          originalFileId: version.original_file_id,
          madeWithAi: version.made_with_ai,
          runId: version.run_id,
          sourceVersionId: version.id,
          note: version.note,
          makeCurrent: true,
        });
      });
      return this.timeline(actor.userId, version.project_id);
    }
    const projectId = await this.db.sql.begin(async (tx) => {
      const [source] = await tx<
        {
          title: string;
          room_type: string;
          kind: string;
          workspace_settings: unknown;
          source_photo_set_id: string | null;
          source_file_id: string | null;
        }[]
      >`
        SELECT title, room_type, kind, workspace_settings, source_photo_set_id, source_file_id
          FROM design_projects WHERE id = ${version.project_id}`;
      const title = (body.title ?? `Copy of ${source!.title}`).slice(0, 80);
      // ARD 03C: a copy of a workspace project is a workspace project with the same photo and
      // settings draft, so it opens in the workspace and can generate. T2: the element locks name
      // versions of the old project, so the copy starts with none.
      const workspace = source!.kind === 'workspace';
      const [p] = await tx<{ id: string }[]>`
        INSERT INTO design_projects (owner_user_id, title, room_type, kind, workspace_settings,
                                     source_photo_set_id, source_file_id, last_opened_at)
        VALUES (${actor.userId}, ${title}, ${source!.room_type}::room_type, ${source!.kind},
                ${JSON.stringify(workspace ? (source!.workspace_settings ?? {}) : {})}::jsonb - 'element_locks',
                ${workspace ? source!.source_photo_set_id : null},
                ${workspace ? source!.source_file_id : null}, ${workspace ? new Date().toISOString() : null})
        RETURNING id`;
      await this.add(tx, {
        projectId: p!.id,
        userId: actor.userId,
        kind: 'copy',
        fileId: version.file_id,
        originalFileId: version.original_file_id,
        madeWithAi: version.made_with_ai,
        runId: version.run_id,
        sourceVersionId: version.id,
        note: version.note,
        makeCurrent: true,
      });
      return p!.id;
    });
    return this.timeline(actor.userId, projectId);
  }

  /**
   * ARD 03C: the timeline for the workspace payload, which checks `ai_workspace` itself (the
   * versions routes keep checking `ai_redesign`).
   */
  async listFor(userId: string, projectId: string): Promise<RedesignVersionList> {
    return this.timeline(userId, projectId);
  }

  // ---- used by the redesign service ---------------------------------------------------------

  /**
   * Adds a version unless the same image is already in the project, and returns its id. Run inside
   * a transaction: the project row is locked so numbers never collide. `makeCurrent` moves the
   * pointer to it; `ifNoCurrent` only when the project has none yet.
   */
  async add(
    tx: TransactionSql,
    v: {
      projectId: string;
      userId: string;
      kind: RedesignVersionKind;
      fileId: string;
      originalFileId: string;
      madeWithAi: boolean;
      runId: string | null;
      sourceVersionId: string | null;
      note?: string | null;
      makeCurrent?: boolean;
      ifNoCurrent?: boolean;
    },
  ): Promise<string> {
    await tx`SELECT 1 FROM design_projects WHERE id = ${v.projectId} FOR UPDATE`;
    // ARD 10: a same-project branch (`copy`) shares its parent's file, so it is always a new row.
    const [existing] =
      v.kind === 'copy'
        ? []
        : await tx<{ id: string }[]>`
      SELECT id FROM redesign_versions
       WHERE project_id = ${v.projectId} AND file_id = ${v.fileId} AND kind <> 'copy'`;
    let id = existing?.id;
    if (!id) {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO redesign_versions
          (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai, run_id,
           source_version_id, note)
        SELECT ${v.projectId}, ${v.userId}, COALESCE(max(number), 0) + 1, ${v.kind}, ${v.fileId},
               ${v.originalFileId}, ${v.madeWithAi}, ${v.runId}, ${v.sourceVersionId}, ${v.note ?? null}
          FROM redesign_versions WHERE project_id = ${v.projectId}
        RETURNING id`;
      id = row!.id;
    }
    if (v.makeCurrent) {
      await tx`
        UPDATE design_projects SET current_redesign_version_id = ${id}, updated_at = now()
         WHERE id = ${v.projectId}`;
    } else if (v.ifNoCurrent) {
      await tx`
        UPDATE design_projects SET current_redesign_version_id = ${id}
         WHERE id = ${v.projectId} AND current_redesign_version_id IS NULL`;
    }
    return id;
  }

  /** The version holding this image in the project, if there is one. */
  async byFile(
    tx: TransactionSql,
    projectId: string,
    fileId: string,
  ): Promise<{ id: string; original_file_id: string } | null> {
    const [row] = await tx<{ id: string; original_file_id: string }[]>`
      SELECT id, original_file_id FROM redesign_versions
       WHERE project_id = ${projectId} AND file_id = ${fileId} AND kind <> 'copy'`;
    return row ?? null;
  }

  // -------------------------------------------------------------------------------------------

  private async own(userId: string, versionId: string): Promise<VersionRow> {
    const [row] = await this.db.sql<VersionRow[]>`
      SELECT v.id, v.project_id, v.number, v.kind, v.file_id, v.original_file_id, v.made_with_ai,
             v.run_id, v.source_version_id, v.note, v.label, v.created_at
        FROM redesign_versions v
        JOIN design_projects p ON p.id = v.project_id AND p.deleted_at IS NULL
       WHERE v.id = ${versionId} AND p.owner_user_id = ${userId}`;
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async timeline(userId: string, projectId: string): Promise<RedesignVersionList> {
    const [p] = await this.db.sql<{ id: string; title: string; current: string | null }[]>`
      SELECT id, title, current_redesign_version_id AS current FROM design_projects
       WHERE id = ${projectId} AND owner_user_id = ${userId} AND deleted_at IS NULL`;
    if (!p) throw new ApiError('NOT_FOUND');
    const rows = await this.db.sql<VersionRow[]>`
      SELECT v.id, v.project_id, v.number, v.kind, v.file_id, v.original_file_id, v.made_with_ai,
             v.run_id, v.source_version_id, v.note, v.label, v.created_at
        FROM redesign_versions v
        JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
       WHERE v.project_id = ${projectId}
       ORDER BY v.number`;
    return {
      project_id: p.id,
      project_title: p.title,
      current_version_id: p.current,
      items: rows.map((r) => ({
        id: r.id,
        project_id: r.project_id,
        number: Number(r.number),
        kind: r.kind,
        file_id: r.file_id,
        original_file_id: r.original_file_id,
        made_with_ai: r.made_with_ai,
        run_id: r.run_id,
        source_version_id: r.source_version_id,
        note: r.note,
        label: r.label,
        is_current: r.id === p.current,
        created_at: new Date(r.created_at).toISOString(),
      })),
    };
  }
}
