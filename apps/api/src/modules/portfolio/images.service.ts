import { Inject, Injectable } from '@nestjs/common';
import type {
  AddPortfolioImage,
  DeleteImageQuery,
  ImageCrop,
  PortfolioImage,
  PortfolioImageOrder,
  UpdatePortfolioImage,
  UpdatePortfolioImageResult,
} from '@tatva/contracts';
import { ntf14DedupeKey, ntf14PortfolioImageHeld } from '@tatva/core';
import { type DbHandle, schema } from '@tatva/db';
import { cropVersion } from '@tatva/storage';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { NotificationService } from '../notifications/notification.service';
import { ProfessionalsService } from '../professionals/professionals.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { refreshSearchText } from './search-text';
import {
  PortfolioService,
  cannotPublish,
  checkTransition,
  type PortfolioCaller,
} from './portfolio.service';
import { PortfolioViews, imageFacts, type FileRow } from './portfolio-views';
import { imageReady } from './rules';

const sameCrop = (a: ImageCrop | null, b: ImageCrop | null) =>
  a === null || b === null ? a === b : cropVersion(a) === cropVersion(b);

/**
 * Photos of one project (08 §2.8 endpoints 6 to 9; P6-PLAN §5 "Image add" and "Image remove").
 * A file still waiting for checks or staff review is accepted: the owner builds the project while
 * ops review (REQ-PRO-005, D-RW-04).
 */
@Injectable()
export class ImagesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly views: PortfolioViews,
    private readonly portfolio: PortfolioService,
    private readonly professionals: ProfessionalsService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async add(
    caller: PortfolioCaller,
    projectId: string,
    body: AddPortfolioImage,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: PortfolioImage; replayed: boolean }> {
    const result = await this.db.db.transaction(async (tx) => {
      const pro = await this.views.professional(caller.userId, tx);
      // 1. Project lock first, file lock second (the J-12 hook must take them in this order).
      const lp = await this.views.load(pro, projectId, tx, 'update');
      // 2. DB §3.5.2: suspended publishing blocks publish and new images.
      if (pro.publishingSuspendedAt) throw new ApiError('PUBLISHING_SUSPENDED');
      return this.idempotency.run(
        tx,
        {
          userId: caller.userId,
          scope: 'POST /professionals/me/portfolio-projects/:id/images',
          key: idempotencyKey,
          body: { project_id: projectId, ...body },
        },
        async () => {
          // 3. The file: the caller's own completed portfolio upload, not refused or removed.
          const [file] = await tx
            .select()
            .from(schema.files)
            .where(eq(schema.files.id, body.file_id))
            .for('share');
          checkFile(file, caller.userId);
          // 4. One file once (D-P6-38), then the per-project limit (L-17).
          const uses = await tx
            .select({ projectId: schema.portfolioImages.projectId })
            .from(schema.portfolioImages)
            .where(eq(schema.portfolioImages.fileId, body.file_id));
          if (uses.some((u) => u.projectId === projectId)) {
            throw new ApiError('INVALID_STATE', { rule: 'already_attached' });
          }
          if (uses.length > 0) throw new ApiError('INVALID_STATE', { rule: 'attached_elsewhere' });
          const limits = await this.settings.get(
            SETTING.portfolioLimits.key,
            SETTING.portfolioLimits.schema,
          );
          if (lp.images.length >= limits.max_images_per_project) {
            throw new ApiError('LIMIT_REACHED', { limit: limits.max_images_per_project });
          }
          // 5. Pairing is gated (D-P6-03, D-P6-13).
          if (body.pair) await this.refusePair();
          // 6. Insert at the end; the first photo becomes the cover.
          const last = lp.images.at(-1)?.image.sortOrder ?? 0;
          const [image] = await tx
            .insert(schema.portfolioImages)
            .values({
              projectId,
              fileId: body.file_id,
              caption: body.caption ?? null,
              crop: body.crop ?? null,
              sortOrder: last + 1,
            })
            .returning();
          if (body.caption) await refreshSearchText(tx, lp.project.id);
          if (!lp.project.coverImageId) {
            await tx
              .update(schema.portfolioProjects)
              .set({ coverImageId: image!.id })
              .where(eq(schema.portfolioProjects.id, projectId));
          }
          // 7. NTF-14 only for a file an automated moderator already flagged (addendum B4).
          const flagged = file!.moderationStatus === 'flagged';
          if (flagged) {
            await this.notifications.emit(tx, {
              userId: caller.userId,
              copy: ntf14PortfolioImageHeld(lp.project.title, projectId),
              entity: { type: 'portfolio_project', id: projectId },
              dedupeKey: ntf14DedupeKey(image!.id),
            });
          }
          // 8. Event, no audit (08 §2.8), completeness.
          await this.events.write(
            tx,
            { userId: caller.userId, role: 'professional' },
            'portfolio_image_added',
            {
              professional_id: pro.id,
              project_id: projectId,
              image_count_after: lp.images.length + 1,
              is_held_for_review: flagged,
              is_pair: false,
            },
          );
          await this.professionals.refreshMissing(pro.id, tx);
          const fresh = await this.views.load(pro, projectId, tx);
          return {
            status: 201,
            resourceType: 'portfolio_image',
            resourceId: image!.id,
            body: await this.views.imageView(fresh, image!.id),
          };
        },
        async (_type, imageId) =>
          this.views.imageView(await this.views.load(pro, projectId, tx), imageId),
      );
    });
    if (!result.replayed && body.crop) {
      await this.portfolio.enqueueCropRender(result.body.id, body.crop);
    }
    return result;
  }

  /**
   * Remove a photo (SRS §13.3 rule 11): the last ready photo of a published project goes only
   * together with a move to draft or hidden (`then_status`). The image row is deleted before its
   * file is marked deleted, so J-15 never meets the RESTRICT key.
   */
  async remove(
    caller: PortfolioCaller,
    projectId: string,
    imageId: string,
    query: DeleteImageQuery,
  ): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const pro = await this.views.professional(caller.userId, tx);
      const lp = await this.views.load(pro, projectId, tx, 'update');
      const p = lp.project;
      const target = lp.images.find((li) => li.image.id === imageId);
      if (!target) throw new ApiError('NOT_FOUND');
      const then = query.then_status;
      const statusChange = then !== undefined && then !== p.status;
      if (then !== undefined) {
        if (p.status === 'held_for_review') throw new ApiError('PROJECT_HELD');
        if (p.moderationHiddenAt) throw new ApiError('INVALID_STATE', { rule: 'removed_by_tatva' });
        if (statusChange) checkTransition(p.status, then);
      }
      const remainingReady = lp.images.filter(
        (li) => li.image.id !== imageId && imageReady(imageFacts(li)),
      );
      const lastVisible =
        p.status === 'published' && imageReady(imageFacts(target)) && remainingReady.length === 0;
      if (lastVisible && then === undefined) throw cannotPublish(['IMAGES_NOT_READY']);

      await tx.delete(schema.portfolioImages).where(eq(schema.portfolioImages.id, imageId));
      await refreshSearchText(tx, p.id);
      await tx
        .update(schema.files)
        .set({ deletedAt: sql`now()` })
        .where(and(eq(schema.files.id, target.file.id), isNull(schema.files.deletedAt)));
      if (target.image.pairKey) {
        await tx
          .update(schema.portfolioImages)
          .set({ pairKey: null, pairRole: null })
          .where(
            and(
              eq(schema.portfolioImages.projectId, projectId),
              eq(schema.portfolioImages.pairKey, target.image.pairKey),
            ),
          );
      }
      const set: Partial<typeof schema.portfolioProjects.$inferInsert> = {};
      // The foreign key already set a removed cover to null; move it to the next ready photo.
      if (p.coverImageId === imageId) set.coverImageId = remainingReady[0]?.image.id ?? null;
      if (statusChange) set.status = then;
      if (Object.keys(set).length > 0) {
        await tx
          .update(schema.portfolioProjects)
          .set(set)
          .where(eq(schema.portfolioProjects.id, projectId));
      }
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'portfolio.image_delete',
        entityType: 'portfolio_image',
        entityId: imageId,
        after: { project_id: projectId, file_id: target.file.id, then_status: then ?? null },
      });
      if (statusChange) {
        await this.portfolio.statusEffects(tx, caller, pro, lp, then, p.publishedAt === null);
      }
      await this.professionals.refreshMissing(pro.id, tx);
    });
  }

  /** Every photo exactly once, else 409 `ORDER_MISMATCH` and the order stays as it was. */
  async order(caller: PortfolioCaller, projectId: string, body: PortfolioImageOrder) {
    await this.db.db.transaction(async (tx) => {
      const pro = await this.views.professional(caller.userId, tx);
      const lp = await this.views.load(pro, projectId, tx, 'update');
      const current = new Set(lp.images.map((li) => li.image.id));
      if (body.image_ids.length !== current.size || body.image_ids.some((i) => !current.has(i))) {
        throw new ApiError('ORDER_MISMATCH');
      }
      for (const [index, id] of body.image_ids.entries()) {
        await tx
          .update(schema.portfolioImages)
          .set({ sortOrder: index + 1 })
          .where(
            and(eq(schema.portfolioImages.id, id), ne(schema.portfolioImages.sortOrder, index + 1)),
          );
      }
    });
  }

  /** Caption and crop (bounds checked by the contract). Pairing is refused while gated. */
  async update(
    caller: PortfolioCaller,
    projectId: string,
    imageId: string,
    body: UpdatePortfolioImage,
  ): Promise<UpdatePortfolioImageResult> {
    let cropChanged = false;
    const result = await this.db.db.transaction(async (tx) => {
      const pro = await this.views.professional(caller.userId, tx);
      const lp = await this.views.load(pro, projectId, tx, 'update');
      const target = lp.images.find((li) => li.image.id === imageId);
      if (!target) throw new ApiError('NOT_FOUND');
      if (body.pair) await this.refusePair();
      const set: Partial<typeof schema.portfolioImages.$inferInsert> = {};
      if (body.caption !== undefined) set.caption = body.caption;
      if (body.room_type !== undefined) set.roomType = body.room_type;
      if (body.crop !== undefined) {
        cropChanged = !sameCrop(target.image.crop ?? null, body.crop);
        set.crop = body.crop;
      }
      if (Object.keys(set).length > 0) {
        await tx
          .update(schema.portfolioImages)
          .set(set)
          .where(eq(schema.portfolioImages.id, imageId));
      }
      if (body.caption !== undefined || body.room_type !== undefined) {
        await refreshSearchText(tx, lp.project.id);
      }
      const fresh = await this.views.load(pro, projectId, tx);
      return { images: [await this.views.imageView(fresh, imageId)] };
    });
    if (cropChanged) await this.portfolio.enqueueCropRender(imageId, body.crop ?? null);
    return result;
  }

  /** D-P6-13: 422 `PAIR_INVALID`. With the switch on, pairing is still not built (D-P6-46). */
  private async refusePair(): Promise<never> {
    const features = await this.settings.get(
      SETTING.portfolioFeatures.key,
      SETTING.portfolioFeatures.schema,
    );
    throw new ApiError('PAIR_INVALID', {
      rule: features.pairing ? 'pairing_not_built' : 'pairing_not_available',
    });
  }
}

/**
 * 422 `FILE_NOT_READY` unless the file is the caller's own completed portfolio upload, not
 * refused by the worker and not removed by Tatva. Another member's file (or none) gets no rule in
 * `details`, so nothing is learned about it.
 */
function checkFile(file: FileRow | undefined, userId: string): void {
  if (!file || file.ownerUserId !== userId) throw new ApiError('FILE_NOT_READY');
  let rule: string | null = null;
  if (file.deletedAt) rule = 'deleted';
  else if (file.purpose !== 'portfolio') rule = 'wrong_purpose';
  else if (!file.uploadCompletedAt) rule = 'not_uploaded';
  else if (file.scanStatus === 'blocked') rule = 'blocked';
  else if (file.moderationStatus === 'removed') rule = 'removed';
  if (rule) throw new ApiError('FILE_NOT_READY', { rule });
}
