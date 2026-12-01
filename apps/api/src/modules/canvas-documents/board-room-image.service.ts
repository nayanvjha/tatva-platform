import { Inject, Injectable } from '@nestjs/common';
import {
  BOARD_ROOM_IMAGE_MAX_REFS,
  boardRoomInstruction,
  type BoardRoomImage,
  type BoardRoomImageList,
  type BoardRoomImageMode,
  type BoardRoomImageStart,
  type BoardRoomImageStarted,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { pgArray } from '../ai/sql-values';
import { projectRoleCan } from '../projects/project-access';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { BoardBriefService } from './board-brief.service';
import { CanvasDocumentsService } from './canvas-documents.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const json = <T>(v: unknown): T | null =>
  typeof v === 'string' ? (JSON.parse(v) as T) : (v as T | null);
const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

interface RunRow {
  id: string;
  user_id: string;
  status: BoardRoomImage['status'];
  error_code: string | null;
  params: unknown;
  output: unknown;
  created_at: string | Date;
}

/**
 * Scenario 2 W2.03: Show me this room. An approved board brief becomes a Tatva AI room picture on the
 * existing `image_generate` path (gateway preflight, spend envelope, worker). The brief's kept fields
 * are the only text input (`boardRoomInstruction`). Board pictures cited by the brief go as pictures
 * only when `asset_rights_v` allows Tatva AI use (Tatva's licensed library and design assets; the
 * worker checks again), three at most; a member's own upload goes as words while D-RW-01 is not
 * recorded (`ai.photos_abroad_allowed`), and the run records it. Photo mode (the workspace pipeline on
 * a project room photo) waits on D-RW-01 and is not built in this step (D-S2-2302): every run is
 * text mode and the run notes why. Outputs are linked to the project as `made_with_ai` with the brief
 * provenance by the worker; placement on the canvas goes through the import path (`ai_output`).
 */
@Injectable()
export class BoardRoomImageService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly briefs: BoardBriefService,
    private readonly docs: CanvasDocumentsService,
  ) {}

  async start(
    actor: UserActor,
    documentId: string,
    body: BoardRoomImageStart,
    key: string | undefined,
  ): Promise<BoardRoomImageStarted> {
    await this.docs.assertOn();
    const { doc, role } = await this.docs.access(this.handle.db, actor.userId, documentId, 'view');
    if (!projectRoleCan(role, 'edit')) throw new ApiError('FORBIDDEN');
    if (!doc.project_id) throw new ApiError('CANVAS_NOT_IN_PROJECT');
    if (!(await this.features.isOn('image_generate'))) throw new ApiError('FEATURE_OFF');
    if (!key || !/^[0-9a-f-]{36}$/i.test(key)) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    const brief = await this.briefs.get(actor, documentId, body.brief_run_id);
    if (brief.state !== 'approved') throw new ApiError('BRIEF_NOT_APPROVED');
    await this.gateway.preflight(actor, 'image_generate');
    const instruction = boardRoomInstruction(brief.fields);
    if (!instruction) throw new ApiError('BRIEF_NOT_APPROVED');

    // The items the kept fields cite, still on the board and visible now, minus the ones left out.
    const exclude = new Set(body.exclude_element_ids ?? []);
    const cited = [
      ...new Set(brief.fields.filter((f) => f.kept).flatMap((f) => f.source_ids)),
    ].filter((id) => !exclude.has(id));
    const els = cited.length
      ? await this.handle.sql<
          { id: string; type: string; file_id: string | null; parent_hidden: boolean }[]
        >`
          SELECT e.id, e.type, e.file_id, coalesce(p.hidden, false) AS parent_hidden
            FROM canvas_elements e LEFT JOIN canvas_elements p ON p.id = e.parent_id
           WHERE e.document_id = ${documentId} AND e.id = ANY (${pgArray(cited)}::uuid[])
             AND e.deleted_at IS NULL AND NOT e.hidden`
      : [];
    const visible = els.filter((e) => !e.parent_hidden);
    const pictureEls = visible.filter(
      (e) => e.file_id && (e.type === 'image' || e.type === 'product'),
    );
    const fileIds = pictureEls.map((e) => e.file_id!);
    const rights = fileIds.length
      ? await this.handle.sql<{ file_id: string; ai_ok: boolean }[]>`
          SELECT file_id, bool_or(ai_use AND current) AS ai_ok
            FROM asset_rights_v WHERE file_id = ANY (${pgArray(fileIds)}::uuid[]) GROUP BY file_id`
      : [];
    const allowed = new Set(rights.filter((r) => r.ai_ok).map((r) => r.file_id));
    const pictures: string[] = [];
    const wordsOnly: string[] = [];
    for (const e of pictureEls) {
      if (allowed.has(e.file_id!) && pictures.length < BOARD_ROOM_IMAGE_MAX_REFS)
        pictures.push(e.file_id!);
      else wordsOnly.push(e.id);
    }

    // Photo mode needs D-RW-01 (a member room photo sent abroad) and is not built yet (D-S2-2302).
    const abroad =
      (await this.settings.getOptional(SETTING.aiPhotosAbroad.key, SETTING.aiPhotosAbroad.schema))
        ?.enabled === true;
    const [photo] = await this.handle.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM project_assets
       WHERE project_id = ${doc.project_id} AND deleted_at IS NULL
         AND (kind = 'redesign_version' OR (kind = 'file' AND source_kind = 'upload'))`;
    const hasPhoto = (photo?.n ?? 0) > 0;
    const mode: BoardRoomImageMode = 'text';
    const modeNote = hasPhoto ? (abroad ? 'photo_mode_not_built' : 'photo_mode_refused') : null;

    const run = await this.gateway.createRun(actor, {
      capability: 'image_generate',
      inputFileIds: [],
      params: {
        kind: 'board_room_image',
        instruction,
        concepts: body.count ?? 1,
        aspect: '4:3',
        document_id: documentId,
        brief_run_id: brief.run_id,
        brief_version: brief.version,
        element_ids: visible.map((e) => e.id).slice(0, 50),
        board_pictures: pictures,
        words_only_ids: wordsOnly.slice(0, 50),
        mode,
        ...(modeNote ? { mode_note: modeNote } : {}),
      },
      nonce: key,
      projectId: doc.project_id,
    });
    return { run_id: run.runId, mode, replayed: run.replayed };
  }

  /** The canvas's room picture runs (a viewer sees finished ones), newest first, with placement. */
  async list(actor: UserActor, documentId: string): Promise<BoardRoomImageList> {
    await this.docs.assertOn();
    const { role } = await this.docs.access(this.handle.db, actor.userId, documentId, 'view');
    const editor = projectRoleCan(role, 'edit');
    const rows = await this.handle.sql<RunRow[]>`
      SELECT id, user_id, status::text AS status, error_code, params, output, created_at
        FROM ai_runs
       WHERE capability = 'image_generate' AND deleted_at IS NULL
         AND params @> ${JSON.stringify({ kind: 'board_room_image', document_id: documentId })}::jsonb
       ORDER BY created_at DESC LIMIT 20`;
    if (rows.length === 0) return { items: [] };
    const outs = await this.handle.sql<
      { id: string; run_id: string; file_id: string | null; checks: unknown; placed: boolean }[]
    >`
      SELECT o.id, o.run_id, o.file_id, o.checks,
             EXISTS (SELECT 1 FROM canvas_elements e
                      WHERE e.document_id = ${documentId} AND e.deleted_at IS NULL
                        AND e.props -> 'generated' ->> 'ai_run_output_id' = o.id::text) AS placed
        FROM ai_run_outputs o
       WHERE o.run_id = ANY (${pgArray(rows.map((r) => r.id))}::uuid[])
       ORDER BY o.variant_index`;
    const items: BoardRoomImage[] = [];
    for (const r of rows) {
      const p = json<Record<string, unknown>>(r.params) ?? {};
      const outputs = outs
        .filter((o) => o.run_id === r.id)
        .map((o) => ({
          output_id: o.id,
          file_id: o.file_id,
          placed: o.placed,
          copied_reference:
            json<{ copied_reference?: boolean }>(o.checks)?.copied_reference === true,
        }));
      if (!editor && outputs.length === 0) continue;
      const notes = json<{ notes?: string[] }>(r.output)?.notes ?? [];
      items.push({
        run_id: r.id,
        status: r.status,
        error_code: r.error_code,
        mode: p.mode === 'photo' ? 'photo' : 'text',
        brief_run_id: String(p.brief_run_id),
        brief_version: Number(p.brief_version ?? 1),
        element_ids: ids(p.element_ids).slice(0, 50),
        picture_ids: ids(p.board_pictures).slice(0, BOARD_ROOM_IMAGE_MAX_REFS),
        words_only_ids: ids(p.words_only_ids).slice(0, 50),
        notes: [...notes, ...(typeof p.mode_note === 'string' ? [p.mode_note] : [])]
          .map((n) => n.slice(0, 120))
          .slice(0, 30),
        outputs,
        mine: r.user_id === actor.userId,
        created_at: iso(r.created_at),
      });
    }
    return { items };
  }
}
