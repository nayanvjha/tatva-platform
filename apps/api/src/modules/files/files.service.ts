import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  DESIGN_ASSET_LIMITS,
  DESIGN_ASSET_MIME,
  MAX_UPLOAD_BYTES,
  NEVER_SERVED_PURPOSES,
  SERVER_ONLY_PURPOSES,
  UPLOAD_MIME,
  type CreateFile,
  type CreateFileResult,
  type DesignAssetKind,
  type FileStatus,
  type FileVariantQuery,
  type RightsRecord,
} from '@tatva/contracts';
import { type DbHandle, LIBRARY_HOLDER_USER_ID, schema } from '@tatva/db';
import { keys, PROCESS_FILE_JOB, type ProcessFileData, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { equalHex, hmacHex } from '../../common/crypto';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, MEDIA_JOBS, STORAGE } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SettingsService } from '../settings/settings.service';

type FileRow = typeof schema.files.$inferSelect;

/** LIVE-03: a content link lives at most this long (the signed read is 5 minutes). */
const CONTENT_MAX_LIFE_S = 600;
/** LIVE-03: the largest variant the API streams (originals stay on signed storage links). */
const CONTENT_MAX_BYTES = 25_000_000;

function variantType(variant: string): string {
  return variant === 'w400' || variant === 'w800' ? 'image/webp' : 'image/jpeg';
}

/** Purposes that need the professional role held (08 §2.7 purpose rules). */
// BF-141 / DS-055: `site_photo` (a wall photo on a site visit) is a professional's upload; it is
// attached to a measurement only for a visit that professional is recording (site visits service).
const PROFESSIONAL_PURPOSES = new Set(['cover', 'portfolio', 'verification', 'site_photo']);
/** Never sent to Rekognition: they never become public (10 §6.2 step 7). */
// SI-003: an uploaded plan image is private to its owner and never shown to anyone else, so it is
// not moderated (as `site_photo`).
export const NOT_MODERATED = new Set([
  'verification',
  'message',
  'data_export',
  'site_photo',
  'plan_input',
  // Scenario 2 W3.02: a sample photo is private to the plan's members, as a site photo.
  'spec_sample',
  // Scenario 2 W4.04: a job's site photo is private to the job's two people (D-S2-4003).
  'project_evidence',
]);

/** ARD 09: an uploaded region mask is at most 2 MiB (an estimate; a 2048 px grey PNG is far less). */
export const AI_MASK_MAX_BYTES = 2 * 1024 * 1024;

export function isReady(
  f: Pick<FileRow, 'scanStatus' | 'exifStripped' | 'moderationStatus'> & { purpose?: string },
) {
  return (
    f.scanStatus === 'clean' &&
    f.exifStripped &&
    (f.moderationStatus === 'approved' ||
      f.moderationStatus === 'not_applicable' ||
      // ARD 08: an inspiration picture is private and never moderated (J-12 leaves it pending, as
      // `ai_input`); it is ready for its owner once scanned and stripped.
      ((f.purpose === 'ai_reference' || f.purpose === 'ai_mask') &&
        f.moderationStatus === 'pending'))
  );
}

export function toStatus(f: FileRow): FileStatus {
  return {
    file_id: f.id,
    purpose: f.purpose,
    scan_status: f.scanStatus,
    moderation_status: f.moderationStatus,
    exif_stripped: f.exifStripped,
    ready: isReady(f),
    width: f.width,
    height: f.height,
  };
}

/**
 * Files (08 §2.7, 10 §6). Bytes go from the app straight to S3 with a presigned POST; the API
 * records, verifies arrival, queues J-12 and later hands out 5-minute signed links.
 */
@Injectable()
export class FilesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(MEDIA_JOBS) private readonly media: Queue<ProcessFileData>,
    private readonly settings: SettingsService,
    private readonly features: FeatureFlagsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async create(userId: string, body: CreateFile): Promise<CreateFileResult> {
    // A room photo for AI (TB-2, D-TB-11): homeowners only, and only while `features.ai` and
    // `ai.capabilities.room_analysis` or `room_redesign` (ARD 03C) are on; size and types from `ai.intake`. Private, moderation
    // left pending by J-12 (D-MB2-11), deleted by J-31 after `ai.retention_days.input_days`.
    if (body.purpose === 'ai_input') return this.createAiInput(userId, body);
    // ARD 08: a member inspiration picture, opened while `features.ai`, `ai_workspace_references` and
    // `room_upload` are on (independent of `room_analysis`); same size and types as `ai.intake`.
    if (body.purpose === 'ai_reference') return this.createAiInput(userId, body, 'reference');
    // ARD 09: an uploaded region mask (canonical PNG, white = edit), while `features.ai`,
    // `ai_workspace_edits` and `room_upload` are on; PNG only, at most AI_MASK_MAX_BYTES. Private.
    if (body.purpose === 'ai_mask') return this.createAiMask(userId, body);
    // Server-only purposes (data_export, ai_input, ai_output), and board_photo until the own-photo
    // moderation policy exists (OD-12, D-MB2-04).
    if ((SERVER_ONLY_PURPOSES as readonly string[]).includes(body.purpose)) {
      throw new ApiError('FILE_PURPOSE_NOT_ALLOWED');
    }
    if (body.purpose === 'board_photo') {
      throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    }
    // BF-141 / DS-055: site photos only while site visits are switched on.
    if (body.purpose === 'site_photo') {
      const visits = await this.settings.get(
        SETTING.planSiteVisit.key,
        SETTING.planSiteVisit.schema,
      );
      if (!visits.enabled)
        throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    }
    // G-11's member mask upload is not offered: `ai_mask` stays server-only (ARD 09 sends selections
    // as vectors and draws the mask on the server).
    // G-13: a Creative Canvas picture only while the web canvas is switched on.
    if (body.purpose === 'canvas_asset') {
      await this.features.assertOn(
        'canvas_web',
        () => new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose }),
      );
    }
    // SI-003: an uploaded plan image only while the confirm-geometry step is switched on.
    if (body.purpose === 'plan_input') {
      await this.features.assertOn(
        'spatial_capture',
        () => new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose }),
      );
    }
    // Scenario 2 W3.02: a physical sample photo only while the specification switch is on. Any
    // member may upload one; the samples service lets only a writer of the plan attach it.
    if (body.purpose === 'spec_sample') {
      await this.features.assertOn(
        'plan_specification',
        () => new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose }),
      );
    }
    if (PROFESSIONAL_PURPOSES.has(body.purpose)) {
      const held = await this.db.db
        .select({ role: schema.userRoles.role })
        .from(schema.userRoles)
        .where(and(eq(schema.userRoles.userId, userId), eq(schema.userRoles.role, 'professional')));
      if (held.length === 0)
        throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    }
    if (body.size_bytes > MAX_UPLOAD_BYTES) {
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: MAX_UPLOAD_BYTES });
    }
    if (!(UPLOAD_MIME as readonly string[]).includes(body.mime)) {
      throw new ApiError('FILE_TYPE_NOT_ALLOWED', { allowed: [...UPLOAD_MIME] });
    }

    return this.record(userId, body);
  }

  private async createAiMask(userId: string, body: CreateFile): Promise<CreateFileResult> {
    const flag = await this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema);
    const open =
      flag.enabled &&
      (await this.features.isOn('ai_workspace_edits')) &&
      (await this.features.isOn('room_upload'));
    if (!open) throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    const held = await this.db.db
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(and(eq(schema.userRoles.userId, userId), eq(schema.userRoles.role, 'homeowner')));
    if (held.length === 0)
      throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    if (body.size_bytes > AI_MASK_MAX_BYTES) {
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: AI_MASK_MAX_BYTES });
    }
    if (body.mime !== 'image/png') {
      throw new ApiError('FILE_TYPE_NOT_ALLOWED', { allowed: ['image/png'] });
    }
    return this.record(userId, body);
  }

  private async createAiInput(
    userId: string,
    body: CreateFile,
    kind: 'room' | 'reference' = 'room',
  ): Promise<CreateFileResult> {
    const [flag, capabilities, intake] = await Promise.all([
      this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema),
      this.settings.getOptional(SETTING.aiCapabilities.key, SETTING.aiCapabilities.schema),
      this.settings.get(SETTING.aiIntake.key, SETTING.aiIntake.schema),
    ]);
    // EC-003: `room_upload` is the sub-switch for AI photo uploads, under `features.ai`.
    // ARD 03C (debt 11): a redesign needs a photo too, so either photo capability opens uploads;
    // a room reading switched off no longer blocks the workspace and Wall Studio.
    const open =
      kind === 'reference'
        ? flag.enabled &&
          (await this.features.isOn('ai_workspace_references')) &&
          (await this.features.isOn('room_upload'))
        : flag.enabled &&
          !!(capabilities?.room_analysis || capabilities?.room_redesign) &&
          (await this.features.isOn('room_upload'));
    if (!open) {
      throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    }
    const held = await this.db.db
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(and(eq(schema.userRoles.userId, userId), eq(schema.userRoles.role, 'homeowner')));
    if (held.length === 0)
      throw new ApiError('FILE_PURPOSE_NOT_ALLOWED', { purpose: body.purpose });
    if (body.size_bytes > intake.max_bytes) {
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: intake.max_bytes });
    }
    if (!(intake.mimes as readonly string[]).includes(body.mime)) {
      throw new ApiError('FILE_TYPE_NOT_ALLOWED', { allowed: [...intake.mimes] });
    }
    return this.record(userId, body);
  }

  /**
   * A content library image (TC-3, D-TC-37, D-TC-52): staff upload it, the library holder owns it,
   * and the rights record is the licence snapshot. Never reachable from `POST /files`
   * (`library_asset` is server-only). Size and types as every upload; J-12 runs on complete.
   */
  async createLibraryFile(
    body: Pick<CreateFile, 'mime' | 'size_bytes' | 'sha256'>,
    sourceKind: 'licensed' | 'tatva_owned',
    rights: RightsRecord,
  ): Promise<CreateFileResult> {
    if (body.size_bytes > MAX_UPLOAD_BYTES) {
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: MAX_UPLOAD_BYTES });
    }
    if (!(UPLOAD_MIME as readonly string[]).includes(body.mime)) {
      throw new ApiError('FILE_TYPE_NOT_ALLOWED', { allowed: [...UPLOAD_MIME] });
    }
    return this.record(
      LIBRARY_HOLDER_USER_ID,
      { ...body, purpose: 'library_asset' },
      { sourceKind, rights },
    );
  }

  /**
   * Scenario 2 W0.06: a design asset file (a GLB model or a texture picture). Opened only by the
   * design assets routes, never by `POST /files` (`design_asset` is server-only). Private; the type
   * must suit the asset kind and the size stays within the files table's own cap.
   */
  async createDesignAssetFile(
    ownerUserId: string,
    kind: DesignAssetKind,
    body: Pick<CreateFile, 'mime' | 'size_bytes' | 'sha256'>,
  ): Promise<CreateFileResult> {
    if (body.size_bytes > DESIGN_ASSET_LIMITS.max_bytes) {
      throw new ApiError('FILE_TOO_LARGE', { max_bytes: DESIGN_ASSET_LIMITS.max_bytes });
    }
    if (!DESIGN_ASSET_MIME[kind].includes(body.mime)) {
      throw new ApiError('FILE_TYPE_NOT_ALLOWED', { allowed: [...DESIGN_ASSET_MIME[kind]] });
    }
    return this.record(ownerUserId, { ...body, purpose: 'design_asset' });
  }

  /** Upload complete for a library file (the holder owns it; staff call through the library). */
  completeLibraryFile(id: string): Promise<FileStatus> {
    return this.complete(LIBRARY_HOLDER_USER_ID, id);
  }

  private async record(
    userId: string,
    body: CreateFile,
    library?: { sourceKind: 'licensed' | 'tatva_owned'; rights: RightsRecord },
  ): Promise<CreateFileResult> {
    const id = randomUUID();
    const key = keys.incoming(id);
    await this.db.db.insert(schema.files).values({
      id,
      ownerUserId: userId,
      purpose: body.purpose,
      storageKey: key,
      mime: body.mime,
      sizeBytes: body.size_bytes,
      sha256: body.sha256,
      moderationStatus: NOT_MODERATED.has(body.purpose) ? 'not_applicable' : 'pending',
      ...(library
        ? {
            sourceKind: library.sourceKind,
            // The Drizzle `FileRights` type predates the strict contract (`RightsRecord` is the schema).
            rights: library.rights as unknown as (typeof schema.files.$inferInsert)['rights'],
          }
        : {}),
    });
    const upload = await this.storage.presignUpload(key, body.mime, body.size_bytes);
    return {
      file_id: id,
      upload: {
        url: upload.url,
        fields: upload.fields,
        expires_at: upload.expiresAt.toISOString(),
      },
    };
  }

  /** Natural idempotency: a repeat answers with the current state (08 §2.7). */
  async complete(userId: string, id: string): Promise<FileStatus> {
    const file = await this.own(userId, id);
    if (!file.uploadCompletedAt) {
      const object = await this.storage.head(file.storageKey);
      if (!object) throw new ApiError('UPLOAD_MISSING');
      await this.db.db
        .update(schema.files)
        .set({ uploadCompletedAt: sql`now()` })
        .where(and(eq(schema.files.id, id), isNull(schema.files.uploadCompletedAt)));
    }
    // Queued on every call while still pending, so a lost enqueue heals on retry; the jobId
    // makes a duplicate a no-op.
    if (file.scanStatus === 'pending') {
      await this.media.add(PROCESS_FILE_JOB, { fileId: id }, { jobId: `j12-${id}` });
    }
    return toStatus(await this.own(userId, id));
  }

  async status(userId: string, id: string): Promise<FileStatus> {
    return toStatus(await this.own(userId, id));
  }

  /**
   * 302 target for `GET /files/{id}` (10 §3.3, §6.3). Only clean, metadata-free files are ever
   * served. Today the only entitled reader is the owner: public copies arrive with publishing
   * (P6) and verification (P7), message participants with messaging (P9). `ai_master` files are
   * never served (ARD 03A).
   */
  async signedUrl(
    userId: string | null,
    id: string,
    variant: FileVariantQuery['variant'],
  ): Promise<string> {
    const file = await this.servable(id);
    const owner = userId !== null && file.ownerUserId === userId;
    if (!owner) throw new ApiError('NOT_FOUND');
    const key = file.variants[variant];
    if (!key) throw new ApiError('NOT_FOUND');
    return (await this.storage.signedRead(key, variantType(variant))).url;
  }

  /**
   * G-10 gap: a short signed link for a reader the caller has already shown may see this picture
   * (someone on the project it sits in). The same servable rules as the owner's link; on top, an
   * AI image still being checked stays with its owner (D-ARD-20), so others get 404 until it is
   * approved. A null reader is "anyone on the project" (a cover everyone there sees). Never logged.
   */
  async signedUrlForReader(
    readerUserId: string | null,
    id: string,
    variant: 'display' | 'thumb',
    ttlSeconds: number,
  ): Promise<string> {
    const file = await this.servable(id);
    const other = file.ownerUserId !== readerUserId;
    if (other && file.purpose === 'ai_output' && file.moderationStatus !== 'approved')
      throw new ApiError('NOT_FOUND');
    // A picture moderation holds (flagged or removed) is never shown to anyone else.
    if (other && (file.moderationStatus === 'flagged' || file.moderationStatus === 'removed'))
      throw new ApiError('NOT_FOUND');
    const key = file.variants[variant];
    if (!key) throw new ApiError('NOT_FOUND');
    return (await this.storage.signedRead(key, variantType(variant), ttlSeconds)).url;
  }

  /**
   * LIVE-03: the owner's 5-minute link for the phone, as data. `url` is the storage link (as the
   * 302 route gives); `path` is the same picture on this API (`GET /files/{id}/content`, signed with
   * an expiry), so the phone loads the bytes from the API host it already trusts, as public images
   * are. Neither the iOS redirect with a bearer header nor a direct storage link showed on iOS.
   */
  async signedLink(
    userId: string,
    id: string,
    variant: FileVariantQuery['variant'],
  ): Promise<{ url: string; path: string; expiresAt: Date }> {
    const file = await this.servable(id);
    if (file.ownerUserId !== userId) throw new ApiError('NOT_FOUND');
    const key = file.variants[variant];
    if (!key) throw new ApiError('NOT_FOUND');
    const { url, expiresAt } = await this.storage.signedRead(key, variantType(variant));
    const exp = Math.floor(expiresAt.getTime() / 1000);
    const sig = this.contentSig(id, variant, exp);
    return {
      url,
      path: `/files/${id}/content?variant=${variant}&exp=${exp}&sig=${sig}`,
      expiresAt,
    };
  }

  /**
   * Scenario 2 W3.02: `signedUrlForReader` plus the API `path` (as `signedLink` gives the owner),
   * for a reader the caller has already shown may see the photo (a member of the plan). The phone
   * loads the path, since a direct storage link did not show on iOS (LIVE-03). Never logged.
   */
  async readerLink(
    readerUserId: string,
    id: string,
    variant: 'display' | 'thumb',
  ): Promise<{ url: string; path: string }> {
    const url = await this.signedUrlForReader(readerUserId, id, variant, 300);
    const exp = Math.floor(Date.now() / 1000) + 300;
    return {
      url,
      path: `/files/${id}/content?variant=${variant}&exp=${exp}&sig=${this.contentSig(id, variant, exp)}`,
    };
  }

  /**
   * LIVE-03: the bytes behind a `path` from `signedLink`. No session: the signature (keyed by the
   * server's OTP HMAC key with its own label) names the file, the variant and the expiry, and the
   * file must still be servable. A wrong, expired or too-long signature answers 404.
   */
  async content(
    id: string,
    variant: FileVariantQuery['variant'],
    exp: number,
    sig: string,
  ): Promise<{ bytes: Buffer; contentType: string; maxAgeS: number }> {
    const now = Math.floor(Date.now() / 1000);
    if (exp <= now || exp > now + CONTENT_MAX_LIFE_S) throw new ApiError('NOT_FOUND');
    if (!equalHex(sig, this.contentSig(id, variant, exp))) throw new ApiError('NOT_FOUND');
    const file = await this.servable(id);
    const key = file.variants[variant];
    if (!key) throw new ApiError('NOT_FOUND');
    const bytes = await this.storage.read(key, CONTENT_MAX_BYTES);
    return { bytes, contentType: variantType(variant), maxAgeS: exp - now };
  }

  /** RR-1: purpose and moderation of the caller's own live file (404 otherwise). */
  async ownFileFacts(
    userId: string,
    id: string,
  ): Promise<{ purpose: string; moderationStatus: string }> {
    const [file] = await this.db.db
      .select({ purpose: schema.files.purpose, moderationStatus: schema.files.moderationStatus })
      .from(schema.files)
      .where(
        and(
          eq(schema.files.id, id),
          eq(schema.files.ownerUserId, userId),
          isNull(schema.files.deletedAt),
        ),
      );
    if (!file) throw new ApiError('NOT_FOUND');
    return file;
  }

  private contentSig(id: string, variant: string, exp: number): string {
    return hmacHex(this.env.OTP_HMAC_KEY, `file-content:v1:${id}:${variant}:${exp}`);
  }

  /** A live, scanned, EXIF-stripped file whose purpose may be served at all (else 404). */
  private async servable(id: string): Promise<FileRow> {
    const [file] = await this.db.db
      .select()
      .from(schema.files)
      .where(and(eq(schema.files.id, id), isNull(schema.files.deletedAt)));
    if (!file) throw new ApiError('NOT_FOUND');
    // ARD 03A (D-ARD-07): an AI image's untagged master is never served, whoever asks; the tagged
    // display, thumbnail and exports are what members see.
    if ((NEVER_SERVED_PURPOSES as readonly string[]).includes(file.purpose)) {
      throw new ApiError('NOT_FOUND');
    }
    if (file.purpose === 'data_export') throw new ApiError('STEP_UP_REQUIRED');
    if (file.scanStatus !== 'clean' || !file.exifStripped) throw new ApiError('NOT_FOUND');
    // D-ARD-20: an AI image held by moderation (flagged or removed) is served to nobody, the owner
    // included; one still being checked stays with its owner. (Lost when LIVE-03 moved the checks
    // here; the ai-output-review e2e caught it.)
    if (
      file.purpose === 'ai_output' &&
      (file.moderationStatus === 'flagged' || file.moderationStatus === 'removed')
    )
      throw new ApiError('NOT_FOUND');
    return file;
  }

  /** Soft delete; J-15 purges the objects within 24 hours (08 §2.7). Idempotent. */
  async remove(userId: string, id: string): Promise<void> {
    const [file] = await this.db.db
      .select()
      .from(schema.files)
      .where(and(eq(schema.files.id, id), eq(schema.files.ownerUserId, userId)));
    if (!file) throw new ApiError('NOT_FOUND');
    if (file.deletedAt) return;
    const [cover] = await this.db.db
      .select({ id: schema.professionals.id })
      .from(schema.professionals)
      .where(eq(schema.professionals.coverFileId, id));
    if (cover) throw new ApiError('FILE_IN_USE', { used_as: 'cover' });
    // A portfolio photo is removed through its project (DELETE .../images/{imageId}).
    const [image] = await this.db.db
      .select({ id: schema.portfolioImages.id })
      .from(schema.portfolioImages)
      .where(eq(schema.portfolioImages.fileId, id));
    if (image) throw new ApiError('FILE_IN_USE', { used_as: 'portfolio' });
    // A submitted verification photo stays with its case until staff decide (P7-PLAN §5).
    const [document] = await this.db.db
      .select({ id: schema.verificationDocuments.id })
      .from(schema.verificationDocuments)
      .where(
        or(
          eq(schema.verificationDocuments.fileId, id),
          eq(schema.verificationDocuments.backFileId, id),
        ),
      );
    if (document) throw new ApiError('FILE_IN_USE', { used_as: 'verification' });
    // Scenario 2 W3.02: a recorded sample photo stays with the plan's specification record.
    const [sample] = await this.db.db
      .select({ id: schema.specSamples.id })
      .from(schema.specSamples)
      .where(eq(schema.specSamples.fileId, id));
    if (sample) throw new ApiError('FILE_IN_USE', { used_as: 'spec_sample' });
    // Scenario 2 W4.04: a photo linked to a job stays with the job's record.
    const [evidence] = await this.db.db
      .select({ id: schema.projectEvidence.id })
      .from(schema.projectEvidence)
      .where(eq(schema.projectEvidence.fileId, id));
    if (evidence) throw new ApiError('FILE_IN_USE', { used_as: 'project_evidence' });
    await this.db.db
      .update(schema.files)
      .set({ deletedAt: sql`now()` })
      .where(and(eq(schema.files.id, id), isNull(schema.files.deletedAt)));
  }

  private async own(userId: string, id: string): Promise<FileRow> {
    const [file] = await this.db.db
      .select()
      .from(schema.files)
      .where(
        and(
          eq(schema.files.id, id),
          eq(schema.files.ownerUserId, userId),
          isNull(schema.files.deletedAt),
        ),
      );
    if (!file) throw new ApiError('NOT_FOUND');
    return file;
  }
}
