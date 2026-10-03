import { Inject, Injectable } from '@nestjs/common';
import type { AdminFileLink } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { and, eq, isNull } from 'drizzle-orm';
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
function entitled(staff: StaffActor, file: FileRow): boolean {
  if (staff.role === 'super_admin') return true;
  const held = file.moderationStatus === 'flagged';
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
}
