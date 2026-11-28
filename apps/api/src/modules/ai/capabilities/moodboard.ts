import { Inject, Injectable } from '@nestjs/common';
import {
  BRIEF_ROOM_LABEL,
  Moodboard,
  type AiRun,
  type CreateMoodboard,
  type RoomType,
  type SaveMoodboardAsBoard,
  type SwapMoodboardItem,
} from '@tatva/contracts';
import { materialNote, paletteWhy } from '@tatva/core';
import { type DbHandle } from '@tatva/db';
import type { UserActor } from '../../../common/access/current-user.decorator';
import { ApiError } from '../../../common/errors/api-error';
import { DB } from '../../../infra/infra.module';
import { BoardsService } from '../../boards/boards.service';
import { AiContextService } from '../context.service';
import { AiGatewayService } from '../gateway.service';
import { AiRunsService } from '../runs.service';
import { pgArray } from '../sql-values';
import { briefVersions } from './design-brief';

/** At most this many board items reach a moodboard as context (newest first), as for a brief. */
const MAX_BOARD_ITEMS = 40;

const FACET_KEY = {
  colour: 'colours',
  material: 'materials',
  furniture: 'furniture_direction',
} as const;

interface SourceRow {
  id: string;
  capability: string;
  status: string;
  params: Record<string, unknown>;
  output: Record<string, unknown> | null;
}

/**
 * Capability 04, AI moodboard v1 (MB-9 T13, TB3.3). Words and colour values only (OD-09, D-TB-26):
 * made from one of the person's done briefs or room readings, through the gateway and J-30, which
 * calls `generateText` and runs the moodboard hook (slugs inside the active vocabulary the API lists in
 * params, D-TB-33). A swap is a child run that replaces one item and counts as a use (D-TB-27). "Save
 * as board" goes through the boards service under its limits (D-TB-28).
 */
/**
 * The vocabulary the output hook accepts, written into the request: a real model can only pick
 * from slugs it has been shown (the hook ends a run `blocked_policy` on any other slug).
 */
export function allowedLines(allowed: { material: string[]; furniture: string[] }): string {
  return [
    `Allowed materials (use only these slugs): ${JSON.stringify(allowed.material)}`,
    `Allowed furniture directions (use only these slugs): ${JSON.stringify(allowed.furniture)}`,
  ].join('\n');
}

@Injectable()
export class MoodboardService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
    private readonly boards: BoardsService,
    private readonly context: AiContextService,
  ) {}

  /** Active material and furniture slugs: the hook refuses anything else. */
  private async allowedSlugs(): Promise<{ material: string[]; furniture: string[] }> {
    const rows = await this.db.sql<{ kind: string; slug: string }[]>`
      SELECT kind::text AS kind, slug::text AS slug FROM tags
       WHERE kind IN ('material', 'furniture') AND status = 'active' ORDER BY slug`;
    return {
      material: rows.filter((r) => r.kind === 'material').map((r) => r.slug),
      furniture: rows.filter((r) => r.kind === 'furniture').map((r) => r.slug),
    };
  }

  private async source(actor: UserActor, runId: string, capability: string): Promise<SourceRow> {
    const [run] = await this.db.sql<SourceRow[]>`
      SELECT id, capability::text AS capability, status::text AS status, params, output FROM ai_runs
       WHERE id = ${runId} AND user_id = ${actor.userId} AND deleted_at IS NULL
         AND NOT (params @> '{"stage":"intake"}'::jsonb)`;
    if (!run || run.capability !== capability || run.status !== 'done' || !run.output) {
      throw new ApiError('AI_RUN_NOT_FOUND');
    }
    return run;
  }

  async create(
    actor: UserActor,
    body: CreateMoodboard,
  ): Promise<{ run: AiRun; replayed: boolean }> {
    await this.gateway.preflight(actor, 'moodboard');
    let text: string;
    let roomType: RoomType | null = null;
    let source: Record<string, string>;
    if ('brief_run_id' in body.from) {
      const brief = await this.source(actor, body.from.brief_run_id, 'design_brief');
      const latest = briefVersions(brief.output!).at(-1)!;
      roomType = (brief.params.room_type as RoomType | undefined) ?? null;
      text = [
        `From a design brief for: ${roomType ? BRIEF_ROOM_LABEL[roomType] : 'a room'}`,
        `Direction: ${latest.sections.direction}`,
        `Must keep: ${latest.sections.must_keep}`,
        `Needs: ${latest.sections.needs}`,
      ].join('\n');
      source = { brief_run_id: brief.id };
    } else if ('board_id' in body.from) {
      // TB-6 (D-TB-39, D-TB-40): own boards only; serialiseBoardContext answers 404 for any other
      // board, a board shared with this person included. Notes only when ticked.
      const boardId = body.from.board_id;
      const includeNotes = body.from.include_notes === true;
      const [board] = await this.db.sql<{ room_type: RoomType | null }[]>`
        SELECT room_type::text AS room_type FROM boards
         WHERE id = ${boardId} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`;
      const items = board
        ? await this.db.sql<{ id: string }[]>`
            SELECT id FROM board_items WHERE board_id = ${boardId}
             ORDER BY created_at DESC LIMIT ${MAX_BOARD_ITEMS}`
        : [];
      const ctx = await this.context.serialiseBoardContext(
        boardId,
        items.map((i) => i.id),
        actor.userId,
        { includeNotes },
      );
      roomType = board?.room_type ?? null;
      text = [
        `From a board for: ${roomType ? BRIEF_ROOM_LABEL[roomType] : 'a room'}`,
        `Board tags: ${JSON.stringify(ctx.tags.map((t) => t.slug))}`,
        `Board colours: ${JSON.stringify(ctx.colours.map((c) => c.hex))}`,
        ...(includeNotes
          ? [`Board notes: ${JSON.stringify(ctx.items.flatMap((i) => i.note_text ?? []))}`]
          : []),
      ].join('\n');
      source = { board_id: boardId };
    } else {
      const reading = await this.source(actor, body.from.analysis_run_id, 'room_analysis');
      const out = {
        ...reading.output!,
        ...((reading.output!.user_edits as object) ?? {}),
      } as Record<string, unknown>;
      roomType = (out.room_type as RoomType | null | undefined) ?? null;
      text = [
        `From a room reading of: ${roomType ? BRIEF_ROOM_LABEL[roomType] : 'a room'}`,
        `Furniture: ${JSON.stringify(out.furniture ?? out.visible_furniture ?? [])}`,
        `Colours: ${JSON.stringify(out.palette ?? [])}`,
      ].join('\n');
      source = { analysis_run_id: reading.id };
    }
    const allowed = await this.allowedSlugs();
    const { runId, replayed } = await this.gateway.createRun(actor, {
      capability: 'moodboard',
      inputFileIds: [],
      userText: [text, allowedLines(allowed)].join('\n'),
      params: { ...source, room_type: roomType, allowed_slugs: allowed },
    });
    return { run: await this.runs.get(actor, runId), replayed };
  }

  /** One replacement in one facet: a child run with `parent_run_id`; counts as a use (D-TB-27). */
  async swap(
    actor: UserActor,
    runId: string,
    body: SwapMoodboardItem,
  ): Promise<{ run: AiRun; replayed: boolean }> {
    await this.gateway.preflight(actor, 'moodboard');
    const parent = await this.source(actor, runId, 'moodboard');
    const current = Moodboard.parse(parent.output);
    const list = current[FACET_KEY[body.facet]] as unknown[];
    if (body.index >= list.length) {
      throw new ApiError('VALIDATION_FAILED', { field: 'index', rule: 'out_of_range' });
    }
    const allowed = await this.allowedSlugs();
    const { runId: childId, replayed } = await this.gateway.createRun(actor, {
      capability: 'moodboard',
      inputFileIds: [],
      parentRunId: parent.id,
      userText: [
        'Replace one item and keep every other item as it is.',
        `Current moodboard: ${JSON.stringify(current)}`,
        `Swap: ${body.facet} ${body.index}`,
        allowedLines(allowed),
      ].join('\n'),
      params: {
        swap: body,
        room_type: parent.params.room_type ?? null,
        allowed_slugs: allowed,
      },
    });
    return { run: await this.runs.get(actor, childId), replayed };
  }

  /** A new private `made_with_ai` board from a done moodboard (D-TB-28); 201 `{board_id}`. */
  async saveAsBoard(
    actor: UserActor,
    runId: string,
    body: SaveMoodboardAsBoard,
    key: string | undefined,
  ) {
    await this.gateway.preflight(actor, 'moodboard');
    const run = await this.source(actor, runId, 'moodboard');
    const board = Moodboard.parse(run.output);
    const names = await this.db.sql<{ slug: string; name: string }[]>`
      SELECT slug::text AS slug, name FROM tags
       WHERE kind IN ('material', 'furniture')
         AND slug = ANY (${pgArray([...board.materials, ...board.furniture_direction])}::citext[])`;
    const name = (slug: string) =>
      names.find((n) => n.slug === slug)?.name ?? slug.replace(/-/g, ' ');
    const roomType = (run.params.room_type as RoomType | null | undefined) ?? null;
    return this.boards.createFromAiMoodboard(
      actor,
      {
        name: body.name ?? `${roomType ? BRIEF_ROOM_LABEL[roomType] : 'Tatva AI'} moodboard`,
        room_type: roomType,
        colours: board.colours,
        // T2-2: the board explains itself: why the palette works, a card per material (finish,
        // where, pairs, avoid, local option, budget band), then the direction. Each note carries
        // its section so the canvas can be composed (`composeMoodboardCanvas`).
        notes: [
          { text: paletteWhy(board.colours), section: 'palette' as const },
          ...board.materials.map((m) => ({
            text: materialNote(m, name(m)),
            section: 'material' as const,
          })),
          {
            text: [
              `Furniture direction: ${board.furniture_direction.map(name).join(', ')}.`,
              board.one_line,
            ]
              .filter((n) => n.trim().length > 0)
              .join(' '),
            section: 'direction' as const,
          },
        ].filter((n) => n.text.trim().length > 0),
        source_run_id: run.id,
      },
      key,
    );
  }
}
