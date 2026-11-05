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
import { type DbHandle } from '@tatva/db';
import type { UserActor } from '../../../common/access/current-user.decorator';
import { ApiError } from '../../../common/errors/api-error';
import { DB } from '../../../infra/infra.module';
import { BoardsService } from '../../boards/boards.service';
import { AiGatewayService } from '../gateway.service';
import { AiRunsService } from '../runs.service';
import { pgArray } from '../sql-values';
import { briefVersions } from './design-brief';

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
@Injectable()
export class MoodboardService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
    private readonly boards: BoardsService,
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
    const { runId, replayed } = await this.gateway.createRun(actor, {
      capability: 'moodboard',
      inputFileIds: [],
      userText: text,
      params: { ...source, room_type: roomType, allowed_slugs: await this.allowedSlugs() },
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
    const { runId: childId, replayed } = await this.gateway.createRun(actor, {
      capability: 'moodboard',
      inputFileIds: [],
      parentRunId: parent.id,
      userText: [
        'Replace one item and keep every other item as it is.',
        `Current moodboard: ${JSON.stringify(current)}`,
        `Swap: ${body.facet} ${body.index}`,
      ].join('\n'),
      params: {
        swap: body,
        room_type: parent.params.room_type ?? null,
        allowed_slugs: await this.allowedSlugs(),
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
        name: body.name ?? `${roomType ? BRIEF_ROOM_LABEL[roomType] : 'AI'} moodboard`,
        room_type: roomType,
        colours: board.colours,
        notes: [
          `Materials: ${board.materials.map(name).join(', ')}`,
          `Furniture direction: ${board.furniture_direction.map(name).join(', ')}`,
          board.one_line,
        ].filter((n) => n.trim().length > 0),
        source_run_id: run.id,
      },
      key,
    );
  }
}
