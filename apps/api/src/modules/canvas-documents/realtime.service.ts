import { Inject, Injectable } from '@nestjs/common';
import type {
  CanvasOp,
  RealtimeDocumentLoad,
  RealtimeDocumentStore,
  RealtimeDocumentStored,
  RealtimeTicket,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { CanvasDocumentsService, ELEMENT_COLUMNS, type ElRow } from './canvas-documents.service';
import { signToken, verifyToken } from './realtime-token';

const iso = (s: number) => new Date(s * 1000).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || 'Member';

/**
 * G-16 (D-G-06): tickets for the realtime service and the two internal routes it calls. The service
 * never touches the database: it loads a canvas and saves changes here, and saves go through the same
 * `CanvasDocumentsService.applyBatch` as the editor's own saves, as the member who made them (their
 * role is checked again on every save, so a removed member's late edits are refused).
 */
@Injectable()
export class RealtimeService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    private readonly docs: CanvasDocumentsService,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private configured(): { secret: string; url: string } {
    const secret = this.env.REALTIME_SECRET;
    const url = this.env.REALTIME_PUBLIC_URL;
    if (!secret || !url) throw new ApiError('SERVICE_UNAVAILABLE', { service: 'realtime' });
    return { secret, url };
  }

  async ticket(actor: UserActor, documentId: string): Promise<RealtimeTicket> {
    await this.docs.assertOn();
    if (!(await this.features.isOn('canvas_realtime'))) throw new ApiError('FEATURE_OFF');
    const { role } = await this.docs.access(this.db, actor.userId, documentId, 'view');
    const { secret, url } = this.configured();
    const cfg = await this.settings.get(SETTING.realtime.key, SETTING.realtime.schema);
    const [u] = (await this.db.execute(
      sql`SELECT name FROM users WHERE id = ${actor.userId}`,
    )) as unknown as { name: string | null }[];
    const exp = Math.floor(Date.now() / 1000) + cfg.ticket_ttl_seconds;
    // W0.03: the project's professional edits the canvas live, as an editor.
    const access =
      role === 'owner' || role === 'editor' || role === 'professional' ? 'edit' : 'read';
    const name = firstName(u?.name);
    return {
      ticket: signToken(secret, { v: 1, u: actor.userId, d: documentId, a: access, n: name, exp }),
      url,
      access,
      expires_at: iso(exp),
      name,
      fallback_after_seconds: cfg.fallback_after_seconds,
    };
  }

  /** The service's own calls carry `Authorization: Realtime <token>` signed with the shared secret. */
  checkService(header: string | undefined): void {
    const secret = this.env.REALTIME_SECRET;
    const token = header?.startsWith('Realtime ') ? header.slice(9) : null;
    const p = secret && token ? verifyToken(secret, token) : null;
    if (!p || p.s !== 'realtime') throw new ApiError('NOT_FOUND');
  }

  async load(id: string): Promise<RealtimeDocumentLoad> {
    const [d] = (await this.db.execute(sql`
      SELECT version, ydoc_version, encode(ydoc_state, 'base64') AS state FROM canvas_documents WHERE id = ${id} AND deleted_at IS NULL`)) as unknown as {
      version: number;
      ydoc_version: number | null;
      state: string | null;
    }[];
    if (!d) throw new ApiError('NOT_FOUND');
    const rows = (await this.db.execute(sql`
      SELECT ${ELEMENT_COLUMNS} FROM canvas_elements WHERE document_id = ${id} AND deleted_at IS NULL`)) as unknown as ElRow[];
    return {
      version: d.version,
      // A saved state is used only while it matches the rows; otherwise the service rebuilds from them.
      ydoc_state: d.ydoc_version === d.version ? d.state : null,
      elements: rows.map((r) => this.docs.element(r) as unknown as Record<string, unknown>),
    };
  }

  async store(id: string, body: RealtimeDocumentStore): Promise<RealtimeDocumentStored> {
    const [u] = (await this.db.execute(sql`
      SELECT id, status::text AS status FROM users WHERE id = ${body.user_id} AND deleted_at IS NULL`)) as unknown as {
      id: string;
      status: string;
    }[];
    if (!u || u.status !== 'active') throw new ApiError('NOT_FOUND');
    const actor = {
      kind: 'user',
      userId: u.id,
      sessionId: 'realtime',
      status: 'active',
      activeRole: null,
    } as UserActor;
    let version: number;
    let merged = false;
    if (body.ops.length) {
      try {
        const r = await this.docs.applyBatch(actor, id, {
          base_version: body.base_version,
          ops: body.ops as unknown as CanvasOp[],
        });
        version = r.version;
        merged = r.merged;
      } catch (e) {
        // A clash with a save made outside the live session: the live document wins (keep mine).
        if (e instanceof ApiError && e.code === 'CANVAS_VERSION_CONFLICT') {
          const now = (e.details as { version: number }).version;
          const r = await this.docs.applyBatch(actor, id, {
            base_version: now,
            ops: (body.ops as unknown as CanvasOp[]).map((o) => o),
          });
          version = r.version;
          merged = true;
        } else throw e;
      }
    } else {
      await this.docs.access(this.db, actor.userId, id, 'edit');
      const [d] = (await this.db.execute(
        sql`SELECT version FROM canvas_documents WHERE id = ${id}`,
      )) as unknown as { version: number }[];
      version = d!.version;
    }
    await this.db.execute(sql`
      UPDATE canvas_documents SET ydoc_state = decode(${body.ydoc_state}, 'base64'), ydoc_version = ${version} WHERE id = ${id}`);
    return { version, merged };
  }
}
