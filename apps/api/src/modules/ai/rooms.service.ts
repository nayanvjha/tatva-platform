import { Inject, Injectable } from '@nestjs/common';
import {
  RoomFindingDetails,
  RoomFindingEdits,
  RoomProvenance,
  type AiRun,
  type AiRunStatus,
  type CreateRoomPhotoSet,
  type PatchRoomFindings,
  type RoomPhotoRefusal,
  type RoomPhotoSet,
  type RoomPhotoSetPhoto,
  type RoomReadingFindings,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB, STORAGE } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { RoomAnalysisService } from './capabilities/room-analysis';
import { pgArray } from './sql-values';

interface FileRow {
  id: string;
  mime: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  storage_key: string;
  variants: Record<string, string> | null;
  scan_status: string;
}

interface SetFileRow {
  set_id: string;
  file_id: string;
  position: number;
  is_main: boolean;
  checks: { warnings?: string[] } | null;
  width: number | null;
  height: number | null;
}

/**
 * EC-008 room photo sets (home design ecosystem Prompt 008, D-EC-0801). A room is up to 5 `ai_input`
 * photos, one the main view. Saving needs no AI: the server checks owner, scan, type, size and
 * resolution itself, so the photos are kept while room reading is "not set up" (spec 12.4 item 1).
 * The reading goes through `RoomAnalysisService` and the gateway like the one-photo reading.
 */
@Injectable()
export class RoomPhotosService {
  /** How long saving waits for J-12 to finish the scan (as the intake check, D-TB-22). Tests shorten it. */
  scanWaitMs = 10_000;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(STORAGE) private readonly storage: Storage,
    private readonly settings: SettingsService,
    private readonly features: FeatureFlagsService,
    private readonly roomAnalysis: RoomAnalysisService,
  ) {}

  private async limits() {
    await this.features.assertOn('room_upload');
    const [sets, intake] = await Promise.all([
      this.settings.get(SETTING.roomPhotoSets.key, SETTING.roomPhotoSets.schema),
      this.settings.get(SETTING.aiIntake.key, SETTING.aiIntake.schema),
    ]);
    return { sets, intake };
  }

  async create(actor: UserActor, body: CreateRoomPhotoSet): Promise<RoomPhotoSet> {
    const { sets, intake } = await this.limits();
    if (body.file_ids.length > sets.max_photos) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.file_ids', rule: 'too_many', max: sets.max_photos }],
      });
    }
    const files = await this.checkedFiles(actor.userId, body.file_ids, intake);
    const main = body.main_file_id ?? body.file_ids[0]!;
    const setId = await this.db.sql
      .begin(async (tx) => {
        const [row] = await tx<{ id: string }[]>`
        INSERT INTO room_photo_sets (user_id) VALUES (${actor.userId}) RETURNING id`;
        for (const [position, f] of files.entries()) {
          await tx`
          INSERT INTO room_photo_set_files (set_id, file_id, position, is_main, checks)
          VALUES (${row!.id}, ${f.id}, ${position}, ${f.id === main},
                  ${JSON.stringify({ warnings: this.warnings(f, sets.min_long_edge_px) })}::jsonb)`;
        }
        return row!.id;
      })
      .catch((err: unknown) => {
        if ((err as { code?: string }).code === '23505') {
          throw new ApiError('VALIDATION_FAILED', {
            issues: [{ path: '$.file_ids', rule: 'already_in_a_room' }],
          });
        }
        throw err;
      });
    return this.get(actor, setId);
  }

  async list(actor: UserActor): Promise<{ items: RoomPhotoSet[] }> {
    await this.features.assertOn('room_upload');
    const ids = await this.db.sql<{ id: string }[]>`
      SELECT id FROM room_photo_sets WHERE user_id = ${actor.userId} AND deleted_at IS NULL
       ORDER BY created_at DESC LIMIT 20`;
    return { items: await Promise.all(ids.map((r) => this.read(actor.userId, r.id))) };
  }

  async get(actor: UserActor, id: string): Promise<RoomPhotoSet> {
    await this.features.assertOn('room_upload');
    return this.read(actor.userId, id);
  }

  async setMain(actor: UserActor, id: string, fileId: string): Promise<RoomPhotoSet> {
    await this.features.assertOn('room_upload');
    const set = await this.read(actor.userId, id);
    if (!set.photos.some((p) => p.file_id === fileId)) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.main_file_id', rule: 'not_in_room' }],
      });
    }
    await this.db.sql.begin(async (tx) => {
      await tx`UPDATE room_photo_set_files SET is_main = false WHERE set_id = ${id}`;
      await tx`UPDATE room_photo_set_files SET is_main = true WHERE set_id = ${id} AND file_id = ${fileId}`;
      await tx`UPDATE room_photo_sets SET updated_at = now() WHERE id = ${id}`;
    });
    return this.read(actor.userId, id);
  }

  async add(actor: UserActor, id: string, fileId: string): Promise<RoomPhotoSet> {
    const { sets, intake } = await this.limits();
    const set = await this.read(actor.userId, id);
    if (set.photos.some((p) => p.file_id === fileId)) return set;
    if (set.photos.length >= sets.max_photos)
      throw new ApiError('INVALID_STATE', { reason: 'full' });
    const [file] = await this.checkedFiles(actor.userId, [fileId], intake);
    // A photo deleted elsewhere (refused by its check, or by the person) frees its place.
    await this.db.sql`
      DELETE FROM room_photo_set_files sf USING files f
       WHERE sf.set_id = ${id} AND f.id = sf.file_id AND f.deleted_at IS NOT NULL`;
    const used = new Set(set.photos.map((p) => p.position));
    const position = [0, 1, 2, 3, 4].find((p) => !used.has(p))!;
    await this.db.sql`
      INSERT INTO room_photo_set_files (set_id, file_id, position, is_main, checks)
      VALUES (${id}, ${file!.id}, ${position}, false,
              ${JSON.stringify({ warnings: this.warnings(file!, sets.min_long_edge_px) })}::jsonb)`.catch(
      (err: unknown) => {
        if ((err as { code?: string }).code === '23505') {
          throw new ApiError('VALIDATION_FAILED', {
            issues: [{ path: '$.file_id', rule: 'already_in_a_room' }],
          });
        }
        throw err;
      },
    );
    await this.db.sql`UPDATE room_photo_sets SET updated_at = now() WHERE id = ${id}`;
    return this.read(actor.userId, id);
  }

  /** Removes one photo and every stored copy of it; the first left becomes the main view if needed. */
  async remove(actor: UserActor, id: string, fileId: string): Promise<RoomPhotoSet> {
    await this.features.assertOn('room_upload');
    const set = await this.read(actor.userId, id);
    const photo = set.photos.find((p) => p.file_id === fileId);
    if (!photo) throw new ApiError('NOT_FOUND');
    if (set.photos.length === 1) throw new ApiError('INVALID_STATE', { reason: 'last_photo' });
    await this.db.sql.begin(async (tx) => {
      await tx`DELETE FROM room_photo_set_files WHERE set_id = ${id} AND file_id = ${fileId}`;
      if (photo.is_main) {
        await tx`
          UPDATE room_photo_set_files SET is_main = true
           WHERE set_id = ${id} AND position = (
             SELECT min(position) FROM room_photo_set_files WHERE set_id = ${id})`;
      }
      await tx`UPDATE room_photo_sets SET updated_at = now() WHERE id = ${id}`;
    });
    await this.deleteFiles(actor.userId, [fileId]);
    return this.read(actor.userId, id);
  }

  /** Deletes the room and every stored copy of its photos. Readings stay in My AI designs. */
  async delete(actor: UserActor, id: string): Promise<void> {
    await this.features.assertOn('room_upload');
    const set = await this.read(actor.userId, id);
    await this.db.sql`UPDATE room_photo_sets SET deleted_at = now() WHERE id = ${id}`;
    await this.db.sql`DELETE FROM room_photo_set_files WHERE set_id = ${id}`;
    await this.deleteFiles(
      actor.userId,
      set.photos.map((p) => p.file_id),
    );
  }

  /** Reads the room from all its photos, main view first (D-EC-0807). */
  async startReading(
    actor: UserActor,
    id: string,
    acceptWarnings: boolean,
    opts: { nonce?: string } = {},
  ): Promise<{ run: AiRun; replayed: boolean }> {
    await this.features.assertOn('room_upload');
    const set = await this.read(actor.userId, id);
    const ordered = [...set.photos].sort(
      (a, b) => Number(b.is_main) - Number(a.is_main) || a.position - b.position,
    );
    const result = await this.roomAnalysis.createFor(
      actor,
      ordered.map((p) => p.file_id),
      acceptWarnings,
      opts,
    );
    await this.db.sql`
      UPDATE room_photo_sets SET reading_run_id = ${result.run.id}, updated_at = now() WHERE id = ${id}`;
    return result;
  }

  async findings(actor: UserActor, runId: string): Promise<RoomReadingFindings> {
    const [run] = await this.db.sql<
      {
        id: string;
        status: AiRunStatus;
        input_file_ids: string[] | string;
        details: unknown;
        user_edits: unknown;
        provenance: unknown;
        set_id: string | null;
      }[]
    >`
      SELECT r.id, r.status, r.input_file_ids, f.details, f.user_edits, f.provenance,
             (SELECT s.id FROM room_photo_sets s
               WHERE s.reading_run_id = r.id AND s.deleted_at IS NULL LIMIT 1) AS set_id
        FROM ai_runs r LEFT JOIN room_findings f ON f.run_id = r.id
       WHERE r.id = ${runId} AND r.user_id = ${actor.userId} AND r.deleted_at IS NULL
         AND r.capability = 'room_analysis' AND NOT (r.params @> '{"stage":"intake"}'::jsonb)`;
    if (!run) throw new ApiError('AI_RUN_NOT_FOUND');
    const details = RoomFindingDetails.safeParse(run.details);
    // ARD 05: the v3 corrections (`user_edits.v3`) belong to the workspace reading; this route keeps
    // the shape installed app builds parse strictly, so they are left out here.
    const { v3: _v3, ...v2Edits } = (run.user_edits ?? {}) as Record<string, unknown>;
    const edits = RoomFindingEdits.safeParse(v2Edits);
    const provenance = RoomProvenance.safeParse(run.provenance);
    return {
      run_id: run.id,
      status: run.status,
      set_id: run.set_id,
      photo_file_ids: parseIds(run.input_file_ids),
      details: details.success ? details.data : null,
      edits: edits.success ? edits.data : {},
      provenance: provenance.success ? provenance.data : null,
    };
  }

  /** The person's own corrections (D-EC-0806). Materials must be active vocabulary. */
  async correct(
    actor: UserActor,
    runId: string,
    body: PatchRoomFindings,
  ): Promise<RoomReadingFindings> {
    const current = await this.findings(actor, runId);
    if (current.status !== 'done' || !current.details) throw new ApiError('INVALID_STATE');
    if (body.materials?.length) {
      const slugs = [...new Set(body.materials.map((m) => m.material))];
      const known = await this.db.sql<{ slug: string }[]>`
        SELECT slug::text AS slug FROM tags
         WHERE kind = 'material' AND status = 'active' AND slug = ANY (${pgArray(slugs)}::citext[])`;
      const have = new Set(known.map((k) => k.slug));
      const unknown = slugs.filter((s) => !have.has(s));
      if (unknown.length > 0) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: unknown.map((s) => ({ path: '$.materials', rule: 'unknown_tag', value: s })),
        });
      }
    }
    const edits = { ...current.edits, ...body, edited_at: new Date().toISOString() };
    // ARD 05: merged into the stored edits, so a workspace correction (`user_edits.v3`) is kept.
    await this.db.sql`
      UPDATE room_findings
         SET user_edits = coalesce(user_edits, '{}'::jsonb) || ${JSON.stringify(edits)}::jsonb,
             updated_at = now()
       WHERE run_id = ${runId}`;
    return this.findings(actor, runId);
  }

  // ---------------------------------------------------------------------------------------------

  private warnings(f: FileRow, minLongEdge: number): RoomPhotoSetPhoto['warnings'] {
    if (f.width == null || f.height == null) return [];
    return Math.max(Number(f.width), Number(f.height)) < minLongEdge ? ['low_resolution'] : [];
  }

  private async read(userId: string, id: string): Promise<RoomPhotoSet> {
    const [set] = await this.db.sql<
      { id: string; reading_run_id: string | null; created_at: Date }[]
    >`
      SELECT id, reading_run_id, created_at FROM room_photo_sets
       WHERE id = ${id} AND user_id = ${userId} AND deleted_at IS NULL`;
    if (!set) throw new ApiError('NOT_FOUND');
    const rows = await this.db.sql<SetFileRow[]>`
      SELECT sf.set_id, sf.file_id, sf.position, sf.is_main, sf.checks, f.width, f.height
        FROM room_photo_set_files sf JOIN files f ON f.id = sf.file_id AND f.deleted_at IS NULL
       WHERE sf.set_id = ${id} ORDER BY sf.position`;
    if (rows.length === 0) throw new ApiError('NOT_FOUND');
    return {
      id: set.id,
      reading_run_id: set.reading_run_id,
      created_at: new Date(set.created_at).toISOString(),
      photos: rows.map((r) => ({
        file_id: r.file_id,
        position: Number(r.position),
        is_main: r.is_main,
        width: r.width == null ? null : Number(r.width),
        height: r.height == null ? null : Number(r.height),
        warnings: (r.checks?.warnings ?? []).filter(
          (w): w is 'low_resolution' => w === 'low_resolution',
        ),
      })),
    };
  }

  /** The person's clean `ai_input` files, in the order asked; refuses like the intake check. */
  private async checkedFiles(
    userId: string,
    ids: readonly string[],
    intake: { max_bytes: number; mimes: readonly string[] },
  ): Promise<FileRow[]> {
    const load = () => this.db.sql<FileRow[]>`
      SELECT id, mime, size_bytes, width, height, storage_key, variants, scan_status FROM files
       WHERE id = ANY (${pgArray(ids)}::uuid[]) AND owner_user_id = ${userId}
         AND purpose = 'ai_input' AND deleted_at IS NULL`;
    let rows = await load();
    if (rows.length !== new Set(ids).size) throw new ApiError('NOT_FOUND');
    const deadline = Date.now() + this.scanWaitMs;
    while (rows.some((r) => r.scan_status === 'pending') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      rows = await load();
    }
    for (const f of rows) {
      if (f.scan_status === 'blocked') await this.refuse(f, 'wrong_file');
      if (f.scan_status !== 'clean') {
        throw new ApiError('AI_PHOTO_UNCLEAR', { reason: 'still_checking' });
      }
      if (!intake.mimes.includes(f.mime)) await this.refuse(f, 'wrong_file');
      if (Number(f.size_bytes) > intake.max_bytes) await this.refuse(f, 'too_large');
    }
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((i) => byId.get(i)!);
  }

  private async refuse(file: FileRow, reason: RoomPhotoRefusal): Promise<never> {
    await this.deleteStored(file);
    await this.db
      .sql`UPDATE files SET deleted_at = now() WHERE id = ${file.id} AND deleted_at IS NULL`;
    throw new ApiError('AI_PHOTO_REFUSED', { reason });
  }

  private async deleteStored(file: Pick<FileRow, 'storage_key' | 'variants'>): Promise<void> {
    const objects = [file.storage_key, ...Object.values(file.variants ?? {})];
    await Promise.all(
      [...new Set(objects)].map((k) => this.storage.remove(k).catch(() => undefined)),
    );
  }

  private async deleteFiles(userId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const rows = await this.db.sql<Pick<FileRow, 'storage_key' | 'variants'>[]>`
      UPDATE files SET deleted_at = now()
       WHERE id = ANY (${pgArray(ids)}::uuid[]) AND owner_user_id = ${userId} AND deleted_at IS NULL
      RETURNING storage_key, variants`;
    await Promise.all(rows.map((r) => this.deleteStored(r)));
  }
}

function parseIds(v: string[] | string): string[] {
  if (Array.isArray(v)) return v;
  return v
    .replace(/[{}]/g, '')
    .split(',')
    .filter((s) => s.length > 0);
}
