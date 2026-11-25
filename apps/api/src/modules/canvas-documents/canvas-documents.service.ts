import { Inject, Injectable } from '@nestjs/common';
import { scene } from '@tatva/core';
import {
  CANVAS_PROPS,
  type CanvasDocument,
  type CanvasDocumentCreate,
  type CanvasDocumentFull,
  type CanvasDocumentList,
  type CanvasElement,
  type CanvasImport,
  type CanvasOp,
  type CanvasOpBatch,
  type CanvasOpResult,
  type ProjectRole,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { projectAccess, projectRoleCan, viewableProjects, type ProjectNeed } from '../projects/project-access';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const json = <T>(v: unknown): T => (typeof v === 'string' ? (JSON.parse(v) as T) : (v as T));

interface DocRow {
  id: string;
  project_id: string | null;
  owner_user_id: string;
  title: string;
  kind: 'infinite' | 'board_a4';
  source_board_id: string | null;
  version: number;
  updated_at: string | Date;
  element_count: number;
}

interface ElRow {
  id: string;
  type: CanvasElement['type'];
  parent_id: string | null;
  z: string | number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  props: unknown;
  locked: boolean;
  version: number;
  file_id: string | null;
  field_versions: unknown;
  deleted_at: string | Date | null;
}

const ELEMENT_COLUMNS = sql`id, type, parent_id, z, x, y, w, h, rotation, props, locked, version, file_id, field_versions, deleted_at`;

/**
 * G-13 (API_PLAN section 5, 09_CANVAS section 7): Creative Canvas documents. A document in a spine
 * project is reached through `projectAccess` (view to read, edit to write, owner to delete); a
 * document with no project is its owner's alone. Every element is a row; a write is a batch of ops
 * against the document version the client last saw, applied in one transaction under a row lock on
 * the document. A stale batch is merged field by field (`field_versions`); only the same field of the
 * same element written after `base_version` is a 409 CANVAS_VERSION_CONFLICT with those rows.
 */
@Injectable()
export class CanvasDocumentsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async assertOn(): Promise<void> {
    if (!(await this.features.isOn('canvas_web'))) throw new ApiError('FEATURE_OFF');
  }

  private limits() {
    return this.settings.get(SETTING.canvasLimits.key, SETTING.canvasLimits.schema);
  }

  /** The document and the caller's role, or NOT_FOUND (deleted, a stranger, a role below `need`). */
  private async access(runner: Runner, me: string, id: string, need: ProjectNeed, lock = false): Promise<{ doc: DocRow; role: ProjectRole }> {
    const [doc] = (await runner.execute(sql`
      SELECT d.id, d.project_id, d.owner_user_id, d.title, d.kind, d.source_board_id, d.version, d.updated_at,
             (SELECT count(*)::int FROM canvas_elements e WHERE e.document_id = d.id AND e.deleted_at IS NULL) AS element_count
        FROM canvas_documents d WHERE d.id = ${id} AND d.deleted_at IS NULL
        ${lock ? sql`FOR UPDATE OF d` : sql``}`)) as unknown as DocRow[];
    if (!doc) throw new ApiError('NOT_FOUND');
    if (doc.project_id) {
      try {
        const head = await projectAccess(runner, me, doc.project_id, need, { missing: 'NOT_FOUND' });
        return { doc, role: head.role };
      } catch {
        throw new ApiError('NOT_FOUND');
      }
    }
    if (doc.owner_user_id !== me || !projectRoleCan('owner', need)) throw new ApiError('NOT_FOUND');
    return { doc, role: 'owner' };
  }

  private view(d: DocRow, role: ProjectRole): CanvasDocument {
    return {
      id: d.id,
      project_id: d.project_id,
      title: d.title,
      kind: d.kind,
      source_board_id: d.source_board_id,
      version: d.version,
      role,
      element_count: Number(d.element_count ?? 0),
      updated_at: iso(d.updated_at),
    };
  }

  private element(r: ElRow): CanvasElement {
    return {
      id: r.id,
      type: r.type,
      parent_id: r.parent_id,
      z: Number(r.z),
      x: r.x,
      y: r.y,
      w: r.w,
      h: r.h,
      rotation: Number(r.rotation),
      props: json<Record<string, unknown>>(r.props) ?? {},
      locked: r.locked,
      version: r.version,
      file_id: r.file_id,
    };
  }

  async list(actor: UserActor): Promise<CanvasDocumentList> {
    await this.assertOn();
    const me = actor.userId;
    const rows = (await this.db.execute(sql`
      SELECT d.id, d.project_id, d.owner_user_id, d.title, d.kind, d.source_board_id, d.version, d.updated_at,
             (SELECT count(*)::int FROM canvas_elements e WHERE e.document_id = d.id AND e.deleted_at IS NULL) AS element_count,
             CASE WHEN d.owner_user_id = ${me} OR hp.owner_user_id = ${me} THEN 'owner' ELSE m.role END AS role
        FROM canvas_documents d
        LEFT JOIN home_projects hp ON hp.id = d.project_id
        LEFT JOIN project_members m ON m.project_id = d.project_id AND m.user_id = ${me} AND m.status = 'active'
       WHERE d.deleted_at IS NULL
         AND ((d.project_id IS NULL AND d.owner_user_id = ${me}) OR d.project_id IN (${viewableProjects(me)}))
       ORDER BY d.updated_at DESC, d.id DESC
       LIMIT 200`)) as unknown as (DocRow & { role: ProjectRole })[];
    return { data: rows.map((r) => this.view(r, r.role)) };
  }

  async create(actor: UserActor, body: CanvasDocumentCreate, key: string | undefined) {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      if (body.home_project_id) {
        const head = await projectAccess(tx, actor.userId, body.home_project_id, 'edit', { lock: true });
        if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
      }
      return this.idempotency.run(
        tx,
        { userId: actor.userId, scope: 'POST /canvas/documents', key, body },
        async () => {
          const [d] = (await tx.execute(sql`
            INSERT INTO canvas_documents (project_id, owner_user_id, title)
            VALUES (${body.home_project_id ?? null}, ${actor.userId}, ${body.title}) RETURNING id`)) as unknown as { id: string }[];
          if (body.home_project_id) {
            await tx.execute(sql`
              INSERT INTO project_assets (project_id, kind, canvas_document_id, title, source_kind, provenance, added_by)
              VALUES (${body.home_project_id}, 'canvas_document', ${d!.id}, ${body.title}, 'canvas',
                      '{"origin":"canvas","linked_by":"member"}'::jsonb, ${actor.userId})
              ON CONFLICT DO NOTHING`);
          }
          const { doc, role } = await this.access(tx, actor.userId, d!.id, 'view');
          return { status: 201, resourceType: 'canvas_document', resourceId: d!.id, body: this.view(doc, role) };
        },
        async (_t, id) => {
          const { doc, role } = await this.access(tx, actor.userId, id, 'view');
          return this.view(doc, role);
        },
      );
    });
  }

  async get(actor: UserActor, id: string): Promise<CanvasDocumentFull> {
    await this.assertOn();
    const { doc, role } = await this.access(this.db, actor.userId, id, 'view');
    const rows = (await this.db.execute(sql`
      SELECT ${ELEMENT_COLUMNS} FROM canvas_elements WHERE document_id = ${id} AND deleted_at IS NULL ORDER BY z, id`)) as unknown as ElRow[];
    return { document: this.view(doc, role), elements: rows.map((r) => this.element(r)) };
  }

  async rename(actor: UserActor, id: string, title: string): Promise<CanvasDocument> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      await this.access(tx, actor.userId, id, 'edit', true);
      await tx.execute(sql`UPDATE canvas_documents SET title = ${title} WHERE id = ${id}`);
      await tx.execute(sql`UPDATE project_assets SET title = ${title} WHERE canvas_document_id = ${id} AND deleted_at IS NULL`);
      const { doc, role } = await this.access(tx, actor.userId, id, 'view');
      return this.view(doc, role);
    });
  }

  async remove(actor: UserActor, id: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      await this.access(tx, actor.userId, id, 'owner', true);
      await tx.execute(sql`UPDATE canvas_documents SET deleted_at = now() WHERE id = ${id}`);
      await tx.execute(sql`UPDATE project_assets SET deleted_at = now() WHERE canvas_document_id = ${id} AND deleted_at IS NULL`);
    });
  }

  /** Props checked per type and size (16 KB, `canvas.limits.props_bytes`). */
  private checkProps(type: CanvasElement['type'], props: Record<string, unknown>, maxBytes: number) {
    const parsed = CANVAS_PROPS[type].safeParse(props);
    if (!parsed.success) throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.props', rule: `props_${type}` }] });
    if (Buffer.byteLength(JSON.stringify(props)) > maxBytes) throw new ApiError('CANVAS_LIMIT_REACHED', { limit: maxBytes, what: 'props_bytes' });
  }

  /** A picture an element may show: the caller's own clean file, or a file of an asset in the document's project. */
  private async checkFile(tx: Tx, me: string, projectId: string | null, fileId: string): Promise<void> {
    const [ok] = (await tx.execute(sql`
      SELECT 1 FROM files f
       WHERE f.id = ${fileId} AND f.deleted_at IS NULL
         AND (f.owner_user_id = ${me}
              OR (${projectId}::uuid IS NOT NULL AND EXISTS (
                    SELECT 1 FROM project_assets a WHERE a.project_id = ${projectId} AND a.deleted_at IS NULL AND a.file_id = f.id)))`)) as unknown as unknown[];
    if (!ok) throw new ApiError('NOT_FOUND');
  }

  async applyBatch(actor: UserActor, id: string, batch: CanvasOpBatch): Promise<CanvasOpResult> {
    await this.assertOn();
    const limits = await this.limits();
    if (batch.ops.length > limits.ops_per_batch) throw new ApiError('CANVAS_LIMIT_REACHED', { limit: limits.ops_per_batch, what: 'ops_per_batch' });
    return this.db.transaction(async (tx) => {
      const { doc, role } = await this.access(tx, actor.userId, id, 'edit', true);
      if (batch.base_version > doc.version) throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.base_version', rule: 'ahead_of_server' }] });
      const touched = [...new Set(batch.ops.map((o) => (o.op === 'create' ? o.element.id : o.id)))];
      const rows = (await tx.execute(sql`
        SELECT ${ELEMENT_COLUMNS} FROM canvas_elements
         WHERE document_id = ${id} AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(touched)}::jsonb)::uuid)`)) as unknown as ElRow[];
      const byId = new Map(rows.map((r) => [r.id, r]));
      // Field merge: which fields of the touched elements were written after the client's version.
      const changedSince = new Map<string, Set<string>>();
      for (const r of rows) {
        const fv = json<Record<string, number>>(r.field_versions) ?? {};
        const changed = new Set(Object.entries(fv).filter(([, v]) => v > batch.base_version).map(([k]) => k));
        if (changed.size) changedSince.set(r.id, changed);
      }
      const clash = scene.conflicts(batch.ops as scene.SceneOp[], changedSince);
      if (clash.length) {
        throw new ApiError('CANVAS_VERSION_CONFLICT', {
          version: doc.version,
          conflicts: clash,
          elements: clash.map((c) => byId.get(c.id)).filter((r): r is ElRow => !!r && !r.deleted_at).map((r) => this.element(r)),
        });
      }
      const next = doc.version + 1;
      const creates = batch.ops.filter((o) => o.op === 'create').length;
      if (Number(doc.element_count) + creates > limits.elements_per_document)
        throw new ApiError('CANVAS_LIMIT_REACHED', { limit: limits.elements_per_document, what: 'elements_per_document' });
      let deletedByEditor = 0;
      for (const o of batch.ops) await this.applyOne(tx, actor.userId, doc, o, next, limits.props_bytes, byId, () => (deletedByEditor += 1));
      await tx.execute(sql`UPDATE canvas_documents SET version = ${next} WHERE id = ${id}`);
      if (deletedByEditor && role !== 'owner') {
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: actor.userId },
          action: 'canvas.elements_delete',
          entityType: 'canvas_document',
          entityId: id,
          after: { deleted: deletedByEditor, version: next },
        });
      }
      const after = (await tx.execute(sql`
        SELECT ${ELEMENT_COLUMNS} FROM canvas_elements
         WHERE document_id = ${id} AND deleted_at IS NULL
           AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(touched)}::jsonb)::uuid)`)) as unknown as ElRow[];
      return { version: next, merged: batch.base_version < doc.version, elements: after.map((r) => this.element(r)) };
    });
  }

  private async applyOne(
    tx: Tx,
    me: string,
    doc: DocRow,
    o: CanvasOp,
    next: number,
    maxBytes: number,
    byId: Map<string, ElRow>,
    onDelete: () => void,
  ): Promise<void> {
    const fv = (fields: string[]) => JSON.stringify(Object.fromEntries(fields.map((f) => [f, next])));
    const parentOk = async (parent: string | null) => {
      if (!parent) return;
      const [p] = (await tx.execute(sql`
        SELECT type FROM canvas_elements WHERE id = ${parent} AND document_id = ${doc.id} AND deleted_at IS NULL`)) as unknown as { type: string }[];
      if (!p || (p.type !== 'group' && p.type !== 'frame')) throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.ops', rule: 'bad_parent' }] });
    };
    if (o.op === 'create') {
      const e = o.element;
      if (byId.has(e.id)) throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.ops', rule: 'element_exists' }] });
      this.checkProps(e.type, e.props, maxBytes);
      await parentOk(e.parent_id);
      const fileId = typeof e.props.file_id === 'string' ? e.props.file_id : null;
      if (fileId) await this.checkFile(tx, me, doc.project_id, fileId);
      await tx.execute(sql`
        INSERT INTO canvas_elements (id, document_id, parent_id, type, z, x, y, w, h, rotation, props, file_id, locked,
                                     field_versions, created_by)
        VALUES (${e.id}, ${doc.id}, ${e.parent_id}, ${e.type}, ${e.z}, ${e.x}, ${e.y}, ${e.w}, ${e.h}, ${e.rotation},
                ${JSON.stringify(e.props)}::jsonb, ${fileId}, ${e.locked},
                ${fv(['parent_id', 'z', 'x', 'y', 'w', 'h', 'rotation', 'props', 'locked'])}::jsonb, ${me})`);
      return;
    }
    const row = byId.get(o.id);
    if (!row || row.deleted_at) throw new ApiError('NOT_FOUND');
    if (o.op === 'delete') {
      await tx.execute(sql`
        WITH RECURSIVE sub AS (
          SELECT id FROM canvas_elements WHERE id = ${o.id}
          UNION ALL SELECT c.id FROM canvas_elements c JOIN sub ON c.parent_id = sub.id)
        UPDATE canvas_elements SET deleted_at = now(), version = version + 1,
               field_versions = field_versions || ${fv(['*'])}::jsonb
         WHERE id IN (SELECT id FROM sub) AND deleted_at IS NULL`);
      onDelete();
      return;
    }
    const fields: Record<string, unknown> = o.op === 'reorder' ? { z: o.z } : o.fields;
    if ('props' in fields) {
      this.checkProps(row.type, fields.props as Record<string, unknown>, maxBytes);
      const fileId = (fields.props as Record<string, unknown>).file_id;
      if (typeof fileId === 'string' && fileId !== row.file_id) await this.checkFile(tx, me, doc.project_id, fileId);
    }
    if ('parent_id' in fields) {
      await parentOk(fields.parent_id as string | null);
      if (fields.parent_id) {
        const [cycle] = (await tx.execute(sql`
          WITH RECURSIVE up AS (
            SELECT id, parent_id FROM canvas_elements WHERE id = ${fields.parent_id as string}
            UNION ALL SELECT c.id, c.parent_id FROM canvas_elements c JOIN up ON c.id = up.parent_id)
          SELECT 1 FROM up WHERE id = ${o.id} LIMIT 1`)) as unknown as unknown[];
        if (cycle) throw new ApiError('VALIDATION_FAILED', { issues: [{ path: '$.ops', rule: 'cycle' }] });
      }
    }
    const sets: SQL[] = [];
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'props') {
        sets.push(sql`props = ${JSON.stringify(v)}::jsonb`);
        const fid = (v as Record<string, unknown>).file_id;
        if (typeof fid === 'string' || fid === null) sets.push(sql`file_id = ${fid}`);
      } else if (['parent_id', 'z', 'x', 'y', 'w', 'h', 'rotation', 'locked'].includes(k)) {
        sets.push(sql`${sql.identifier(k)} = ${v as string | number | boolean | null}`);
      }
    }
    sets.push(sql`version = version + 1`);
    sets.push(sql`field_versions = field_versions || ${fv(Object.keys(fields))}::jsonb`);
    await tx.execute(sql`UPDATE canvas_elements SET ${sql.join(sets, sql`, `)} WHERE id = ${o.id}`);
  }

  /** An uploaded file or a project asset placed as an image element (G-13: these two sources only). */
  async importInto(actor: UserActor, id: string, body: CanvasImport): Promise<CanvasOpResult> {
    await this.assertOn();
    const { doc } = await this.access(this.db, actor.userId, id, 'edit');
    let fileId: string | null = null;
    let w = 400;
    let h = 300;
    let ai = false;
    if (body.source === 'file') {
      const [f] = (await this.db.execute(sql`
        SELECT id, width, height, purpose::text AS purpose FROM files
         WHERE id = ${body.file_id} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`)) as unknown as { id: string; width: number | null; height: number | null; purpose: string }[];
      if (!f) throw new ApiError('NOT_FOUND');
      fileId = f.id;
      w = f.width ?? w;
      h = f.height ?? h;
      ai = f.purpose === 'ai_output';
    } else {
      if (!doc.project_id) throw new ApiError('NOT_FOUND');
      const [a] = (await this.db.execute(sql`
        SELECT a.made_with_ai, coalesce(a.file_id, d.file_id, la.file_id, rv.file_id, o.file_id) AS file_id
          FROM project_assets a
          LEFT JOIN studio_designs d ON d.id = a.studio_design_id
          LEFT JOIN library_assets la ON la.id = a.library_asset_id
          LEFT JOIN redesign_versions rv ON rv.id = a.redesign_version_id
          LEFT JOIN ai_run_outputs o ON o.id = a.ai_run_output_id
         WHERE a.id = ${body.asset_id} AND a.project_id = ${doc.project_id} AND a.deleted_at IS NULL`)) as unknown as { made_with_ai: boolean; file_id: string | null }[];
      if (!a || !a.file_id) throw new ApiError('NOT_FOUND');
      fileId = a.file_id;
      ai = a.made_with_ai;
      const [f] = (await this.db.execute(sql`SELECT width, height FROM files WHERE id = ${fileId}`)) as unknown as { width: number | null; height: number | null }[];
      w = f?.width ?? w;
      h = f?.height ?? h;
    }
    // Fit the picture into 800 units on its long side (a target), keeping its proportions.
    const scale = Math.min(1, 800 / Math.max(w, h));
    const [top] = (await this.db.execute(sql`
      SELECT coalesce(max(z), 0)::float AS z FROM canvas_elements WHERE document_id = ${id} AND deleted_at IS NULL
         AND parent_id IS NOT DISTINCT FROM ${body.parent_id ?? null}`)) as unknown as { z: number }[];
    return this.applyBatch(actor, id, {
      base_version: doc.version,
      ops: [
        {
          op: 'create',
          element: {
            id: randomUUID(),
            type: 'image',
            parent_id: body.parent_id ?? null,
            z: Number(top?.z ?? 0) + 1,
            x: body.x,
            y: body.y,
            w: Math.round(w * scale),
            h: Math.round(h * scale),
            rotation: 0,
            props: { file_id: fileId, made_with_ai: ai, status: 'ready' },
            locked: false,
          },
        },
      ],
    });
  }
}
