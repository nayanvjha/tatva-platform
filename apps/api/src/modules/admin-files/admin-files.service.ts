import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminFileLink,
  AdminReviewList,
  ModerationDecision,
  ModerationDecisionResult,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';

type FileRow = typeof schema.files.$inferSelect;

/**
 * Per-record entitlement of 08 §4.4.3 with the records that exist today (D-P5-11): ops read
 * verification images and held images; support reads held images, never verification files;
 * a super admin reads any file. Report targets and access grants join with P7 and P14.
 */
const REVIEWED = ['cover', 'portfolio'] as const;
const WAITING = ['pending', 'flagged'] as const;
const REVIEW_PAGE = 100;
function entitled(staff: StaffActor, file: FileRow): boolean {
  if (staff.role === 'super_admin') return true;
  // Held means waiting for a staff decision: flagged by a moderator or pending review (D-RW-04).
  const held = file.moderationStatus === 'flagged' || file.moderationStatus === 'pending';
  if (staff.role === 'ops') return held || file.purpose === 'verification';
  return held && file.purpose !== 'verification';
}

@Injectable()
export class AdminFilesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly audit: AuditService,
  ) {}

  async link(staff: StaffActor, id: string, reason: string): Promise<AdminFileLink> {
    const [file] = await this.db.db
      .select()
      .from(schema.files)
      .where(and(eq(schema.files.id, id), isNull(schema.files.deletedAt)));
    // Outside the entitlement, blocked and missing all answer the same 404.
    if (!file || !entitled(staff, file) || file.scanStatus === 'blocked') {
      throw new ApiError('NOT_FOUND');
    }
    if (file.scanStatus === 'pending') throw new ApiError('FILE_NOT_READY');
    // Documents are checked at full resolution; held images at display size.
    const key = file.purpose === 'verification' ? file.variants.original : file.variants.display;
    if (!key) throw new ApiError('NOT_FOUND');
    const signed = await this.storage.signedRead(key, 'image/jpeg');
    await this.db.db.transaction((tx) =>
      this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'file.read_private',
        entityType: 'file',
        entityId: file.id,
        after: { purpose: file.purpose },
      }),
    );
    return {
      url: signed.url,
      expires_at: signed.expiresAt.toISOString(),
      mime: 'image/jpeg',
      width: file.width,
      height: file.height,
    };
  }

  /** The image review queue (D-RW-04): processed cover and portfolio images awaiting a decision. */
  async reviewQueue(): Promise<AdminReviewList> {
    const waiting = and(
      inArray(schema.files.purpose, [...REVIEWED]),
      inArray(schema.files.moderationStatus, [...WAITING]),
      eq(schema.files.scanStatus, 'clean'),
      isNull(schema.files.deletedAt),
    );
    const rows = await this.db.db
      .select({
        id: schema.files.id,
        purpose: schema.files.purpose,
        moderationStatus: schema.files.moderationStatus,
        ownerUserId: schema.files.ownerUserId,
        ownerName: schema.users.name,
        width: schema.files.width,
        height: schema.files.height,
        createdAt: schema.files.createdAt,
      })
      .from(schema.files)
      .innerJoin(schema.users, eq(schema.users.id, schema.files.ownerUserId))
      .where(waiting)
      .orderBy(asc(schema.files.createdAt))
      .limit(REVIEW_PAGE);
    const total = await this.db.db.$count(schema.files, waiting);
    return {
      data: rows.map((r) => ({
        file_id: r.id,
        purpose: r.purpose as (typeof REVIEWED)[number],
        moderation_status: r.moderationStatus as (typeof WAITING)[number],
        owner_user_id: r.ownerUserId,
        owner_name: r.ownerName,
        width: r.width,
        height: r.height,
        created_at: new Date(r.createdAt).toISOString(),
      })),
      total,
    };
  }

  /**
   * Approve or remove a waiting image, audited with the staff reason. Only `pending` and
   * `flagged` images can be decided; anything else answers 409 INVALID_STATE.
   */
  async decide(
    staff: StaffActor,
    id: string,
    body: ModerationDecision,
    reason: string,
  ): Promise<ModerationDecisionResult> {
    const next = body.decision === 'approve' ? 'approved' : 'removed';
    return this.db.db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          purpose: schema.files.purpose,
          moderationStatus: schema.files.moderationStatus,
          scanStatus: schema.files.scanStatus,
        })
        .from(schema.files)
        .where(and(eq(schema.files.id, id), isNull(schema.files.deletedAt)))
        .for('update');
      if (!current || !(REVIEWED as readonly string[]).includes(current.purpose)) {
        throw new ApiError('NOT_FOUND');
      }
      if (
        current.scanStatus !== 'clean' ||
        !(WAITING as readonly string[]).includes(current.moderationStatus)
      ) {
        throw new ApiError('INVALID_STATE');
      }
      await tx.update(schema.files).set({ moderationStatus: next }).where(eq(schema.files.id, id));
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'file.moderation_decided',
        entityType: 'file',
        entityId: id,
        before: { moderation_status: current.moderationStatus },
        after: { moderation_status: next },
      });
      return { file_id: id, moderation_status: next };
    });
  }
}
