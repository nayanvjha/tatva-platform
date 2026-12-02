import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AdaptCandidate,
  type AdaptResult,
  type AdaptResultV2,
  BenchProposal,
  type BenchRequest,
  type CreateDesignProject,
  type DesignAttribution,
  type DesignDna,
  DesignExport,
  type DesignExportFormat,
  type DesignLibrary,
  type DesignProject,
  type DesignProjectList,
  type DesignProjectV2,
  type DesignScene,
  DesignSceneAny,
  type DesignSceneV2,
  type DesignStatus,
  type DesignVersionList,
  type RoomType,
  type RuleOverride,
  type SaveDesignSceneAny,
  type ShareDesignResult,
  type SharedDesign,
  type SharedDesignV2,
  type ValidationReport,
  type DesignVisibility,
} from '@tatva/contracts';
import {
  ADAPT_METHOD,
  DEMO_LIBRARY,
  DEMO_MATERIALS,
  ENGINE,
  adaptRoom,
  attributionLine,
  proposeBenchOptions,
  buildDesignDna,
  downgradeScene,
  estimatedMeasurementCount,
  normaliseSceneStates,
  overrideProblems,
  sceneToDxf,
  sceneToGlb,
  upgradeScene,
  usesV2Parts,
  validateScene,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { clientAcceptsSceneV2 } from '../../common/request-context';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { IdeasService } from '../ideas/ideas.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { LiveRulesService } from '../rulebook/live-rules.service';

interface ProjectRow {
  id: string;
  title: string;
  room_type: RoomType;
  visibility: DesignVisibility;
  current_version: number;
  source_idea_id: string | null;
  attribution: { professional_name: string; professional_slug: string } | null;
  created_at: string | Date;
  updated_at: string | Date;
  scene: unknown;
  validation: ValidationReport | null;
  errors: number | null;
  warnings: number | null;
  readiness: ValidationReport['readiness'] | null;
}

const COLUMNS = sql`p.id, p.title, p.room_type, p.visibility, p.current_version, p.source_idea_id,
  p.attribution, p.created_at, p.updated_at, v.scene, v.validation, v.errors, v.warnings, v.readiness`;
const FROM = sql`design_projects p
  LEFT JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version`;

const iso = (d: string | Date) => (d instanceof Date ? d : new Date(d)).toISOString();
/** A file name from the project title: lower-case letters, digits and hyphens only (D-TB-92). */
export function exportFilename(title: string, format: DesignExportFormat): string {
  const slug = title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  return `${slug || 'design'}.${format}`;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A stored scene, v1 or v2, read as v2 (D-TB-58: the upgrade is lossless). */
const readScene = (raw: unknown): DesignSceneV2 => upgradeScene(DesignSceneAny.parse(raw));

/** Same rule, same values, same reason: the override the member already saved. */
function sameOverride(a: RuleOverride, b: RuleOverride): boolean {
  const values = (o: RuleOverride) =>
    JSON.stringify(Object.entries(o.values).sort(([x], [y]) => x.localeCompare(y)));
  return a.rule_id === b.rule_id && a.reason === b.reason && values(a) === values(b);
}

/**
 * The server stamps overrides (D-TB-61): one the previous version already held, unchanged, keeps
 * its stored stamp; a new or changed one (or one without a stamp) is the caller's, now. A client
 * can neither claim nor clear who overrode a rule.
 */
function stampOverrides(
  scene: DesignSceneV2,
  previous: readonly RuleOverride[],
  me: string,
  now: string,
): DesignSceneV2 {
  return {
    ...scene,
    rule_overrides: scene.rule_overrides.map((o) => {
      const kept = previous.find((p) => sameOverride(p, o));
      return {
        ...o,
        by_user_id: kept?.by_user_id ?? me,
        at: kept?.by_user_id ? (kept.at ?? now) : now,
      };
    }),
  };
}

/**
 * AI design slice (26-AI-DESIGN-PLATFORM doc 03): private room projects whose scene graph is
 * saved as append-only versions. The API validates every saved scene with the deterministic
 * engine in `@tatva/design` and stores the report beside it; the client's own report is never
 * trusted. Every query carries the owner predicate: another member's project is 404, never 403.
 * `features.design_studio` off answers 404 on every route except status.
 */
@Injectable()
export class DesignService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly idempotency: IdempotencyService,
    private readonly ideas: IdeasService,
    private readonly live: LiveRulesService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async status(): Promise<DesignStatus> {
    const flag = await this.settings.get(SETTING.designFeatures.key, SETTING.designFeatures.schema);
    return { enabled: flag.enabled };
  }

  private async assertOn(): Promise<void> {
    if (!(await this.status()).enabled) throw new ApiError('NOT_FOUND');
  }

  library(): Promise<DesignLibrary> {
    return this.assertOn().then(() => ({
      items: [...DEMO_LIBRARY],
      materials: [...DEMO_MATERIALS],
    }));
  }

  private async owned(runner: Runner, me: string, id: string, lock = false): Promise<ProjectRow> {
    const rows = (await runner.execute(sql`
      SELECT ${COLUMNS} FROM ${FROM}
       WHERE p.id = ${id} AND p.owner_user_id = ${me} AND p.deleted_at IS NULL
       ${lock ? sql`FOR UPDATE OF p` : sql``}`)) as unknown as ProjectRow[];
    const row = rows[0];
    if (!row) throw new ApiError('DESIGN_PROJECT_NOT_FOUND');
    return row;
  }

  private attribution(
    row: Pick<ProjectRow, 'source_idea_id' | 'attribution'>,
  ): DesignAttribution | null {
    if (!row.source_idea_id || !row.attribution) return null;
    return {
      idea_id: row.source_idea_id,
      professional_name: row.attribution.professional_name,
      professional_slug: row.attribution.professional_slug,
      line: attributionLine(row.attribution.professional_name),
    };
  }

  /**
   * D-TB-56: a client that sends `x-tatva-scene-versions` with 2 gets the v2 scene; any other gets
   * the v1 scene when nothing v2-only is used, else `scene: null` (the response shape is unchanged).
   */
  private toProject(row: ProjectRow): DesignProject | DesignProjectV2 {
    const scene = row.current_version > 0 ? readScene(row.scene) : null;
    const base = {
      id: row.id,
      title: row.title,
      room_type: row.room_type,
      visibility: row.visibility,
      version: row.current_version,
      validation: row.current_version > 0 ? row.validation : null,
      attribution: this.attribution(row),
      created_at: iso(row.created_at),
      updated_at: iso(row.updated_at),
    };
    if (clientAcceptsSceneV2()) return { ...base, scene };
    return { ...base, scene: scene ? downgradeScene(scene) : null };
  }

  // ---------------------------------------------------------------------------------------------

  async list(actor: UserActor): Promise<DesignProjectList> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT ${COLUMNS} FROM ${FROM}
       WHERE p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
       ORDER BY p.updated_at DESC, p.id DESC
       LIMIT 100`)) as unknown as ProjectRow[];
    return {
      items: rows.map((r) => ({
        id: r.id,
        title: r.title,
        room_type: r.room_type,
        visibility: r.visibility,
        version: r.current_version,
        source_idea_id: r.source_idea_id,
        readiness: r.readiness,
        errors: Number(r.errors ?? 0),
        warnings: Number(r.warnings ?? 0),
        updated_at: iso(r.updated_at),
      })),
    };
  }

  async get(actor: UserActor, id: string): Promise<DesignProject | DesignProjectV2> {
    await this.assertOn();
    return this.toProject(await this.owned(this.db, actor.userId, id));
  }

  /** Design DNA of a visible idea; IDEA_NOT_FOUND for anything the caller may not see. */
  private async dna(actor: UserActor, ideaId: string): Promise<DesignDna> {
    const idea = await this.ideas.detail(actor, ideaId);
    const tags = (await this.db.execute(sql`
      SELECT t.slug::text AS slug FROM file_tags ft JOIN tags t ON t.id = ft.tag_id
       WHERE ft.file_id = ${idea.image.file_id} AND t.kind = 'material' AND t.status = 'active'
         AND ft.source IN ('professional', 'staff', 'confirmed')
       ORDER BY t.sort_order, t.slug`)) as unknown as { slug: string }[];
    return buildDesignDna({
      idea_id: idea.id,
      styles: idea.styles.map((s) => s.slug),
      room_type: idea.room_type,
      confirmed_material_tags: tags.map((t) => t.slug),
      dominant_hex: idea.colours.map((c) => c.hex),
      professional_name: idea.professional.display_name,
      professional_slug: idea.professional.slug,
    });
  }

  async create(
    actor: UserActor,
    body: CreateDesignProject,
    key: string | undefined,
  ): Promise<{ status: number; body: DesignProject | DesignProjectV2; replayed: boolean }> {
    await this.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.designLimits.key, SETTING.designLimits.schema);
    const dna = body.source_idea_id ? await this.dna(actor, body.source_idea_id) : null;
    const attribution = dna
      ? {
          professional_name: dna.source.professional_name,
          professional_slug: dna.source.professional_slug,
        }
      : null;
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: me, scope: 'POST /design/projects', key, body },
        async () => {
          await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
          const [count] = (await tx.execute(sql`
            SELECT count(*)::int AS n FROM design_projects
             WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
          if (Number(count?.n ?? 0) >= limits.projects_per_user) {
            throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.projects_per_user });
          }
          const [row] = (await tx.execute(sql`
            INSERT INTO design_projects (owner_user_id, title, room_type, source_idea_id, attribution)
            VALUES (${me}, ${body.title}, ${body.room_type}::room_type, ${dna?.idea_id ?? null},
                    ${attribution ? JSON.stringify(attribution) : null}::jsonb)
            RETURNING id`)) as unknown as { id: string }[];
          return {
            status: 201,
            resourceType: 'design_project',
            resourceId: row!.id,
            body: this.toProject(await this.owned(tx, me, row!.id)),
          };
        },
        async (_type, id) => this.toProject(await this.owned(tx, me, id)),
      ),
    );
  }

  /**
   * ARD 11: a room designer project made from a workspace photo reading plus typed sizes. The
   * caller (the workspace scene route) has checked the flag, the owner of the workspace project and
   * the reading; this applies the same project limit as `create`, re-derives every measurement state
   * from its source (D-TB-03), re-validates the scene, and stores version 1 in one transaction with
   * `source_workspace_project_id` set to the member's own workspace project. AI3-11: a room planned
   * from typed sizes alone has no workspace project (`sourceWorkspaceProjectId` null).
   */
  async createApproximate(
    actor: UserActor,
    input: {
      title: string;
      roomType: RoomType;
      scene: DesignSceneV2;
      /** AI3-11: null for a room planned from typed sizes alone (no workspace photo project). */
      sourceWorkspaceProjectId: string | null;
      /** T2-7b: the AI concept the room was made from (checked by the caller to be the member's). */
      sourceOutputId?: string | null;
    },
  ): Promise<{ id: string; readiness: ValidationReport['readiness'] }> {
    await this.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.designLimits.key, SETTING.designLimits.schema);
    const scene = upgradeScene(normaliseSceneStates(input.scene));
    const report = validateScene(scene, { rules: this.live.forScene(scene) });
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT 1 FROM users WHERE id = ${me} FOR UPDATE`);
      const [count] = (await tx.execute(sql`
        SELECT count(*)::int AS n FROM design_projects
         WHERE owner_user_id = ${me} AND deleted_at IS NULL`)) as unknown as { n: number }[];
      if (Number(count?.n ?? 0) >= limits.projects_per_user) {
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.projects_per_user });
      }
      const [row] = (input.sourceWorkspaceProjectId === null
        ? await tx.execute(sql`
        INSERT INTO design_projects (owner_user_id, title, room_type, current_version)
        VALUES (${me}, ${input.title}, ${input.roomType}::room_type, 1)
        RETURNING id`)
        : await tx.execute(sql`
        INSERT INTO design_projects (owner_user_id, title, room_type, source_workspace_project_id, source_output_id, current_version)
        SELECT ${me}, ${input.title}, ${input.roomType}::room_type, w.id, ${input.sourceOutputId ?? null}, 1
          FROM design_projects w
         WHERE w.id = ${input.sourceWorkspaceProjectId} AND w.owner_user_id = ${me}
           AND w.kind = 'workspace' AND w.deleted_at IS NULL
        RETURNING id`)) as unknown as { id: string }[];
      if (!row) throw new ApiError('NOT_FOUND');
      await tx.execute(sql`
        INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
        VALUES (${row.id}, 1, ${JSON.stringify(scene)}::jsonb, ${JSON.stringify(report)}::jsonb,
                ${report.errors}, ${report.warnings}, ${report.readiness}, ${me})`);
      return { id: row.id, readiness: report.readiness };
    });
  }

  /**
   * Saves a new version. The scene is re-validated here; the stored report is the server's.
   * A v1 save onto a latest scene that uses v2-only parts is 409 DESIGN_SCENE_NEWER (D-TB-57),
   * checked before the version so a stale old app gets the error that explains it.
   * 409 DESIGN_VERSION_CONFLICT unless `base_version` is current (two devices editing at once).
   * An override of a rule that is not an assumption is 422 DESIGN_OVERRIDE_NOT_ALLOWED (D-TB-61).
   * Stored as v2 whatever was sent; overrides stamped by the server.
   */
  async save(
    actor: UserActor,
    id: string,
    body: SaveDesignSceneAny,
  ): Promise<DesignProject | DesignProjectV2> {
    await this.assertOn();
    const me = actor.userId;
    const limits = await this.settings.get(SETTING.designLimits.key, SETTING.designLimits.schema);
    return this.db.transaction(async (tx) => {
      const row = await this.owned(tx, me, id, true);
      const latest = row.current_version > 0 ? readScene(row.scene) : null;
      if (body.scene.schema_version === 1 && latest && usesV2Parts(latest)) {
        throw new ApiError('DESIGN_SCENE_NEWER', { current_version: row.current_version });
      }
      if (row.current_version !== body.base_version) {
        throw new ApiError('DESIGN_VERSION_CONFLICT', { current_version: row.current_version });
      }
      if (body.scene.room.room_type !== row.room_type) {
        throw new ApiError('VALIDATION_FAILED', { field: 'scene.room.room_type' });
      }
      if (row.current_version >= limits.versions_per_project) {
        throw new ApiError('DESIGN_LIMIT_REACHED', { limit: limits.versions_per_project });
      }
      const refused = overrideProblems(body.scene);
      if (refused.length) {
        throw new ApiError('DESIGN_OVERRIDE_NOT_ALLOWED', {
          rule_ids: refused.map((p) => p.rule_id),
          problems: refused,
        });
      }
      // The state is the server's call too: recomputed from each source and its on-site confirmation (D-TB-03).
      const scene = stampOverrides(
        upgradeScene(normaliseSceneStates(this.withOrigin(body.scene, row))),
        latest?.rule_overrides ?? [],
        me,
        new Date().toISOString(),
      );
      const report = validateScene(scene, { rules: this.live.forScene(scene) });
      const version = row.current_version + 1;
      await tx.execute(sql`
        INSERT INTO design_versions (project_id, version, scene, validation, errors, warnings, readiness, created_by)
        VALUES (${id}, ${version}, ${JSON.stringify(scene)}::jsonb, ${JSON.stringify(report)}::jsonb,
                ${report.errors}, ${report.warnings}, ${report.readiness}, ${me})`);
      await tx.execute(
        sql`UPDATE design_projects SET current_version = ${version} WHERE id = ${id}`,
      );
      return this.toProject(await this.owned(tx, me, id));
    });
  }

  /** The origin is the server's record: a client cannot claim or drop an attribution. */
  private withOrigin<S extends DesignScene | DesignSceneV2>(scene: S, row: ProjectRow): S {
    const idea = row.source_idea_id;
    return {
      ...scene,
      origin: {
        kind: idea
          ? 'adapted_from_idea'
          : scene.origin.kind === 'adapted_from_idea'
            ? 'blank'
            : scene.origin.kind,
        idea_id: idea,
        strategy: scene.origin.strategy,
      },
    };
  }

  async versions(actor: UserActor, id: string): Promise<DesignVersionList> {
    await this.assertOn();
    await this.owned(this.db, actor.userId, id);
    const rows = (await this.db.execute(sql`
      SELECT version, errors, warnings, created_at FROM design_versions
       WHERE project_id = ${id} ORDER BY version DESC LIMIT 100`)) as unknown as {
      version: number;
      errors: number;
      warnings: number;
      created_at: string | Date;
    }[];
    return { items: rows.map((r) => ({ ...r, created_at: iso(r.created_at) })) };
  }

  /** Rule-based candidates for the project's current room; nothing is saved until the member picks. */
  async adapt(
    actor: UserActor,
    id: string,
    ideaId: string | null | undefined,
  ): Promise<AdaptResult | AdaptResultV2> {
    await this.assertOn();
    const row = await this.owned(this.db, actor.userId, id);
    if (row.current_version === 0) throw new ApiError('DESIGN_ROOM_REQUIRED');
    const scene = readScene(row.scene);
    const source = ideaId ?? row.source_idea_id;
    const dna = source ? await this.dna(actor, source) : null;
    const empty = { ...scene, objects: [] };
    const candidates = adaptRoom(empty, { dna, rules: this.live.forScene(empty) });
    if (clientAcceptsSceneV2()) return { method: ADAPT_METHOD, dna, candidates };
    // An older app reads v1 candidates only: a candidate whose scene cannot downgrade (an
    // L-shaped room, a column, an override) is left out, so such a room answers none (D-TB-56).
    const v1: AdaptCandidate[] = [];
    for (const c of candidates) {
      const down = downgradeScene(c.scene);
      if (down) v1.push({ ...c, scene: down });
    }
    return { method: ADAPT_METHOD, dna, candidates: v1 };
  }

  /**
   * TB-7 (D-TB-46): the three bench options for one wall (or part of it) of the project's current
   * scene, from the bench engine; read only, nothing is saved until the member places one.
   */
  async benchOptions(actor: UserActor, id: string, body: BenchRequest): Promise<BenchProposal> {
    await this.assertOn();
    const row = await this.owned(this.db, actor.userId, id);
    if (row.current_version === 0) throw new ApiError('DESIGN_ROOM_REQUIRED');
    const scene = readScene(row.scene);
    const proposal = proposeBenchOptions(scene, { ...body, rules: this.live.forScene(scene) });
    return BenchProposal.parse({ ...proposal, assumptions: { ...proposal.assumptions } });
  }

  /**
   * TB-10 (D-TB-92, D-TB-93): the saved scene as a DXF plan drawing or a glTF binary model, owner
   * only, behind the design switch like every other route. Always from the v2 upgrade whatever
   * `x-tatva-scene-versions` says: the file is not a scene on the wire. Nothing is stored.
   */
  async exportScene(
    actor: UserActor,
    id: string,
    format: DesignExportFormat,
  ): Promise<DesignExport> {
    await this.assertOn();
    const row = await this.owned(this.db, actor.userId, id);
    if (row.current_version === 0) throw new ApiError('DESIGN_ROOM_REQUIRED');
    const scene = readScene(row.scene);
    const data =
      format === 'dxf' ? Buffer.from(sceneToDxf(scene), 'utf8') : Buffer.from(sceneToGlb(scene));
    return DesignExport.parse({
      format,
      filename: exportFilename(row.title, format),
      content_type: format === 'dxf' ? 'application/dxf' : 'model/gltf-binary',
      bytes: data.length,
      data_base64: data.toString('base64'),
      units: format === 'dxf' ? 'mm' : 'm',
      estimated_count: estimatedMeasurementCount(scene),
      engine: ENGINE,
      generated_at: new Date().toISOString(),
    });
  }

  async share(
    actor: UserActor,
    id: string,
    visibility: DesignVisibility,
  ): Promise<ShareDesignResult> {
    await this.assertOn();
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const row = await this.owned(tx, me, id, true);
      if (visibility === 'private') {
        await tx.execute(sql`
          UPDATE design_projects SET visibility = 'private', share_token_hash = NULL WHERE id = ${id}`);
        return { visibility, token: null };
      }
      if (row.current_version === 0) throw new ApiError('DESIGN_ROOM_REQUIRED');
      const token = randomBytes(32).toString('base64url');
      await tx.execute(sql`
        UPDATE design_projects SET visibility = 'link', share_token_hash = ${hashToken(token)} WHERE id = ${id}`);
      return { visibility, token };
    });
  }

  /**
   * Link holders read the current version only: no owner identity, no history. A client that
   * cannot read v2 asking for a scene with v2-only parts gets 409 DESIGN_SCENE_NEWER: the link
   * is good, the app is too old (SharedDesign needs a scene, so there is no null to answer).
   */
  async shared(token: string): Promise<SharedDesign | SharedDesignV2> {
    await this.assertOn();
    const rows = (await this.db.execute(sql`
      SELECT ${COLUMNS} FROM ${FROM}
       WHERE p.share_token_hash = ${hashToken(token)} AND p.visibility = 'link'
         AND p.deleted_at IS NULL AND p.current_version > 0`)) as unknown as ProjectRow[];
    const row = rows[0];
    if (!row) throw new ApiError('DESIGN_SHARE_NOT_FOUND');
    const scene = readScene(row.scene);
    const base = {
      title: row.title,
      room_type: row.room_type,
      validation: row.validation!,
      attribution: this.attribution(row),
      updated_at: iso(row.updated_at),
    };
    if (clientAcceptsSceneV2()) return { ...base, scene };
    const v1 = downgradeScene(scene);
    if (!v1) throw new ApiError('DESIGN_SCENE_NEWER');
    return { ...base, scene: v1 };
  }

  async remove(actor: UserActor, id: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      await this.owned(tx, actor.userId, id, true);
      await tx.execute(sql`
        UPDATE design_projects SET deleted_at = now(), visibility = 'private', share_token_hash = NULL
         WHERE id = ${id}`);
    });
  }
}
