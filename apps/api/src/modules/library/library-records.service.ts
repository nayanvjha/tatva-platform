import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateLibraryLicence,
  CreateLibrarySource,
  LibraryLicence,
  LibraryLicenceList,
  LibraryLicencesQuery,
  LibrarySource,
  LibrarySourceList,
  UpdateLibraryLicence,
  UpdateLibrarySource,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import {
  CHECK_VIOLATION,
  FOREIGN_KEY_VIOLATION,
  LICENCE_COLUMNS,
  NEVER_LIST_NAME,
  NEVER_LIST_URL,
  REFUSED_CHANNELS,
  SOURCE_COLUMNS,
  pgCode,
  toLicence,
  toSource,
  type LicenceRow,
  type SourceRow,
} from './library-shared';

/** Lists are short (a handful of agreements and providers); one page holds them all. */
const LIST_CAP = 500;

/**
 * Library sources and licences (TC3.2; D-TC-38, D-TC-39, D-TC-41, D-TC-58). A source is who
 * supplies content; a licence is one set of terms on a source, fixed once written. Every write
 * takes the staff reason and writes one audit row in its transaction.
 */
@Injectable()
export class LibraryRecordsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------------------------------
  // Sources
  // ------------------------------------------------------------------------------------------

  async sourceRow(run: Pick<Tx, 'execute'>, id: string, lock = false): Promise<SourceRow> {
    const [row] = (await run.execute(sql`
      SELECT ${SOURCE_COLUMNS} FROM content_sources s WHERE s.id = ${id}
      ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as SourceRow[];
    if (!row) throw new ApiError('LIBRARY_SOURCE_NOT_FOUND');
    return row;
  }

  async listSources(): Promise<LibrarySourceList> {
    const rows = (await this.db.db.execute(sql`
      SELECT ${SOURCE_COLUMNS} FROM content_sources s
       ORDER BY s.created_at DESC, s.id DESC LIMIT ${LIST_CAP}`)) as unknown as SourceRow[];
    return { data: rows.map(toSource) };
  }

  async createSource(
    staff: StaffActor,
    body: CreateLibrarySource,
    reason: string,
  ): Promise<LibrarySource> {
    if (REFUSED_CHANNELS.has(body.channel)) {
      throw new ApiError('LIBRARY_CHANNEL_REFUSED', { reason: `channel_${body.channel}` });
    }
    if (NEVER_LIST_NAME.test(body.name)) {
      throw new ApiError('LIBRARY_CHANNEL_REFUSED', { reason: 'never_list' });
    }
    try {
      return await this.db.db.transaction(async (tx) => {
        const [created] = (await tx.execute(sql`
          INSERT INTO content_sources (channel, name, agreement_ref, professional_id, notes,
                                       created_by_staff)
          VALUES (${body.channel}::content_channel, ${body.name}, ${body.agreement_ref ?? null},
                  ${body.professional_id ?? null}, ${body.notes ?? null}, ${staff.staffId})
          RETURNING id`)) as unknown as { id: string }[];
        const row = await this.sourceRow(tx, created!.id);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'library.source_create',
          entityType: 'content_source',
          entityId: row.id,
          after: { channel: row.channel, status: row.status },
        });
        return toSource(row);
      });
    } catch (err) {
      if (pgCode(err) === FOREIGN_KEY_VIOLATION) throw new ApiError('NOT_FOUND');
      throw err;
    }
  }

  async updateSource(
    staff: StaffActor,
    id: string,
    body: UpdateLibrarySource,
    reason: string,
  ): Promise<LibrarySource> {
    return this.db.db.transaction(async (tx) => {
      const before = await this.sourceRow(tx, id, true);
      await tx.execute(sql`
        UPDATE content_sources SET
          status = ${body.status ?? before.status},
          notes = ${body.notes === undefined ? before.notes : body.notes},
          agreement_ref = ${body.agreement_ref === undefined ? before.agreement_ref : body.agreement_ref}
        WHERE id = ${id}`);
      const after = await this.sourceRow(tx, id);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'library.source_update',
        entityType: 'content_source',
        entityId: id,
        before: { status: before.status },
        after: { status: after.status, fields: Object.keys(body) },
      });
      return toSource(after);
    });
  }

  // ------------------------------------------------------------------------------------------
  // Licences
  // ------------------------------------------------------------------------------------------

  async licenceRow(run: Pick<Tx, 'execute'>, id: string, lock = false): Promise<LicenceRow> {
    const [row] = (await run.execute(sql`
      SELECT ${LICENCE_COLUMNS} FROM content_licences l WHERE l.id = ${id}
      ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as LicenceRow[];
    if (!row) throw new ApiError('LIBRARY_LICENCE_NOT_FOUND');
    return row;
  }

  async listLicences(query: LibraryLicencesQuery): Promise<LibraryLicenceList> {
    const rows = (await this.db.db.execute(sql`
      SELECT ${LICENCE_COLUMNS} FROM content_licences l
       WHERE (${query.source_id ?? null}::uuid IS NULL OR l.source_id = ${query.source_id ?? null})
       ORDER BY l.created_at DESC, l.id DESC LIMIT ${LIST_CAP}`)) as unknown as LicenceRow[];
    return { data: rows.map(toLicence) };
  }

  async createLicence(
    staff: StaffActor,
    body: CreateLibraryLicence,
    reason: string,
  ): Promise<LibraryLicence> {
    if (body.original_source_url && NEVER_LIST_URL.test(body.original_source_url)) {
      throw new ApiError('LIBRARY_CHANNEL_REFUSED', { reason: 'never_list' });
    }
    if (body.expires_at && new Date(body.expires_at) <= new Date(body.starts_at ?? Date.now())) {
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'expires_at', rule: 'after_starts_at' }],
      });
    }
    try {
      return await this.db.db.transaction(async (tx) => {
        await this.sourceRow(tx, body.source_id);
        const [created] = (await tx.execute(sql`
          INSERT INTO content_licences (
            source_id, licence_type, rights_holder, creator_name, original_source_url,
            allowed_display, allowed_commercial, allowed_edit, allowed_ai_features,
            allowed_ai_training, attribution_required, attribution_text, attribution_url,
            hotlink_only, starts_at, expires_at, review_due_at, takedown_contact, evidence_file_id,
            created_by_staff)
          VALUES (
            ${body.source_id}, ${body.licence_type}, ${body.rights_holder},
            ${body.creator_name ?? null}, ${body.original_source_url ?? null},
            ${body.allowed_display}, ${body.allowed_commercial}, ${body.allowed_edit},
            ${body.allowed_ai_features}, ${body.allowed_ai_training}, ${body.attribution_required},
            ${body.attribution_text ?? null}, ${body.attribution_url ?? null}, ${body.hotlink_only},
            coalesce(${body.starts_at ?? null}::timestamptz, now()), ${body.expires_at ?? null},
            ${body.review_due_at}, ${body.takedown_contact ?? null}, ${body.evidence_file_id ?? null},
            ${staff.staffId})
          RETURNING id`)) as unknown as { id: string }[];
        const row = await this.licenceRow(tx, created!.id);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'library.licence_create',
          entityType: 'content_licence',
          entityId: row.id,
          after: {
            source_id: row.source_id,
            licence_type: row.licence_type,
            allowed_display: row.allowed_display,
            allowed_commercial: row.allowed_commercial,
            hotlink_only: row.hotlink_only,
          },
        });
        return toLicence(row);
      });
    } catch (err) {
      if (pgCode(err) === FOREIGN_KEY_VIOLATION) throw new ApiError('NOT_FOUND');
      throw err;
    }
  }

  /** D-TC-41: only `expires_at` (earlier), `review_due_at` and `takedown_contact` change. */
  async updateLicence(
    staff: StaffActor,
    id: string,
    body: UpdateLibraryLicence,
    reason: string,
  ): Promise<LibraryLicence> {
    try {
      return await this.db.db.transaction(async (tx) => {
        const before = await this.licenceRow(tx, id, true);
        if (body.expires_at !== undefined) {
          const next = new Date(body.expires_at);
          if (before.expires_at !== null && next > new Date(before.expires_at)) {
            throw new ApiError('LICENCE_IMMUTABLE', { field: 'expires_at' });
          }
          if (next <= new Date(before.starts_at)) {
            throw new ApiError('VALIDATION_FAILED', {
              fields: [{ path: 'expires_at', rule: 'after_starts_at' }],
            });
          }
        }
        await tx.execute(sql`
          UPDATE content_licences SET
            expires_at = coalesce(${body.expires_at ?? null}::timestamptz, expires_at),
            review_due_at = coalesce(${body.review_due_at ?? null}::timestamptz, review_due_at),
            takedown_contact = ${body.takedown_contact === undefined ? before.takedown_contact : body.takedown_contact}
          WHERE id = ${id}`);
        const after = await this.licenceRow(tx, id);
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'library.licence_update',
          entityType: 'content_licence',
          entityId: id,
          before: { expires_at: before.expires_at, review_due_at: before.review_due_at },
          after: { expires_at: after.expires_at, review_due_at: after.review_due_at },
        });
        return toLicence(after);
      });
    } catch (err) {
      if (pgCode(err) === CHECK_VIOLATION) throw new ApiError('LICENCE_IMMUTABLE');
      throw err;
    }
  }
}
