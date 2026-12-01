import { Inject, Injectable } from '@nestjs/common';
import { checkBusinessRules, measurementIssues } from '@tatva/ai';
import {
  BRIEF_ROOM_LABEL,
  BRIEF_TIMELINE_LABEL,
  BRIEF_TIMELINE_NOT_STATED,
  DesignBrief,
  DesignBriefVersion,
  type AiRun,
  type CreateDesignBrief,
  type DesignBriefSections,
  type PatchDesignBrief,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../../common/access/current-user.decorator';
import { ApiError } from '../../../common/errors/api-error';
import { DB } from '../../../infra/infra.module';
import { ConversationsService } from '../../conversations/conversations.service';
import { AiContextService } from '../context.service';
import { AiGatewayService } from '../gateway.service';
import { AiRunsService } from '../runs.service';
import { pgArray } from '../sql-values';

/** At most this many board items reach the brief as context (newest first). */
const MAX_BOARD_ITEMS = 40;

/** Contact details never travel in a brief a professional receives (D-TB-30). */
const CONTACT_RULES = new Set(['phone', 'email', 'url']);

export interface BriefRow {
  id: string;
  status: string;
  params: Record<string, unknown>;
  output: Record<string, unknown> | null;
}

/** The versions of a done brief; version 1 is the AI draft until the person edits or sends it. */
export function briefVersions(output: Record<string, unknown>): DesignBriefVersion[] {
  const stored = output.versions;
  if (Array.isArray(stored) && stored.length > 0) {
    return stored.map((v) => DesignBriefVersion.parse(v));
  }
  const draft = DesignBrief.parse({ sections: output.sections, flags: output.flags });
  return [
    {
      version: 1,
      sections: draft.sections,
      edited_at: new Date(0).toISOString(),
      after_send: false,
      sent_at: null,
      conversation_id: null,
    },
  ];
}

/** "Living room brief", from the room the person chose. */
export function briefTitle(params: Record<string, unknown>): string {
  const room = params.room_type as keyof typeof BRIEF_ROOM_LABEL | undefined;
  return `${(room && BRIEF_ROOM_LABEL[room]) || 'Room'} brief`;
}

/**
 * Capability 03, design brief (MB-9 T08, TB3.2). Input: the person's five answers (no budget while
 * MVP-D-043 is open, D-TB-24), optionally their room reading and one of their own boards. The run goes
 * through the gateway and J-30, which calls `generateText`, copies the timeline answer into the output
 * (`OUTPUT_COPIES`) and runs the brief hook (D-TB-33). Edits and versions live in
 * `output.versions[]` (D-TB-25); a sent version is locked.
 */
@Injectable()
export class DesignBriefService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
    private readonly context: AiContextService,
    private readonly conversations: ConversationsService,
  ) {}

  async create(
    actor: UserActor,
    body: CreateDesignBrief,
  ): Promise<{ run: AiRun; replayed: boolean }> {
    await this.gateway.preflight(actor, 'design_brief');
    const lines: string[] = [
      `Room: ${BRIEF_ROOM_LABEL[body.room_type]}`,
      `What the room should do: ${body.needs.trim() || 'Not stated'}`,
      `What must stay: ${body.must_keep.trim() || 'Nothing, start fresh'}`,
      `Timeline: ${body.timeline ? BRIEF_TIMELINE_LABEL[body.timeline] : BRIEF_TIMELINE_NOT_STATED}`,
    ];

    if (body.style_ids.length > 0) {
      const styles = await this.db.sql<{ id: string; name: string }[]>`
        SELECT id, name FROM styles WHERE id = ANY (${pgArray(body.style_ids)}::uuid[])`;
      if (styles.length !== new Set(body.style_ids).size) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.style_ids', rule: 'unknown_style' }],
        });
      }
      lines.push(`Style: ${styles.map((s) => s.name).join(', ')}`);
    }

    if (body.analysis_run_id) {
      const [reading] = await this.db.sql<{ output: Record<string, unknown> | null }[]>`
        SELECT output FROM ai_runs
         WHERE id = ${body.analysis_run_id} AND user_id = ${actor.userId} AND capability = 'room_analysis'
           AND status = 'done' AND deleted_at IS NULL AND NOT (params @> '{"stage":"intake"}'::jsonb)`;
      if (!reading?.output) throw new ApiError('AI_RUN_NOT_FOUND');
      const out = { ...reading.output, ...((reading.output.user_edits as object) ?? {}) } as Record<
        string,
        unknown
      >;
      lines.push(
        `Room reading: furniture ${JSON.stringify(out.furniture ?? out.visible_furniture ?? [])}, ` +
          `colours ${JSON.stringify(out.palette ?? [])}, lighting ${JSON.stringify(out.lighting ?? [])}`,
      );
    }

    if (body.board_id) {
      const items = await this.db.sql<{ id: string }[]>`
        SELECT bi.id FROM board_items bi JOIN boards b ON b.id = bi.board_id
         WHERE b.id = ${body.board_id} AND b.owner_user_id = ${actor.userId} AND b.deleted_at IS NULL
         ORDER BY bi.created_at DESC LIMIT ${MAX_BOARD_ITEMS}`;
      // Own boards only: serialiseBoardContext answers 404 for anyone else's (never a shared-in board).
      const ctx = await this.context.serialiseBoardContext(
        body.board_id,
        items.map((i) => i.id),
        actor.userId,
        { includeNotes: body.include_notes === true },
      );
      lines.push(
        `Board: tags ${JSON.stringify(ctx.tags.map((t) => t.slug))}, colours ${JSON.stringify(
          ctx.colours.map((c) => c.hex),
        )}${body.include_notes ? `, notes ${JSON.stringify(ctx.items.flatMap((i) => i.note_text ?? []))}` : ''}`,
      );
    }

    const { runId, replayed } = await this.gateway.createRun(actor, {
      capability: 'design_brief',
      inputFileIds: [],
      userText: lines.join('\n'),
      params: {
        room_type: body.room_type,
        timeline: body.timeline ?? null,
        // J-30 copies this into `sections.timeline`, and the hook checks it (D-TB-24, D-TB-33).
        expected_timeline: body.timeline
          ? BRIEF_TIMELINE_LABEL[body.timeline]
          : BRIEF_TIMELINE_NOT_STATED,
        ...(body.analysis_run_id ? { analysis_run_id: body.analysis_run_id } : {}),
        ...(body.board_id ? { board_id: body.board_id } : {}),
      },
    });
    return { run: await this.runs.get(actor, runId), replayed };
  }

  /** The caller's own brief run (not deleted); 404 for anything else. */
  async own(actor: UserActor, runId: string): Promise<BriefRow> {
    const [run] = await this.db.sql<(BriefRow & { capability: string })[]>`
      SELECT id, capability, status, params, output FROM ai_runs
       WHERE id = ${runId} AND user_id = ${actor.userId} AND deleted_at IS NULL`;
    // W2.02 (D-S2-2201): a board brief is a design_brief run with its own routes; never edited here.
    if (!run || run.capability !== 'design_brief' || run.params?.kind === 'board_brief')
      throw new ApiError('AI_RUN_NOT_FOUND');
    return run;
  }

  /**
   * Edits the latest version (D-TB-25). A sent latest version is locked: the edit needs
   * `new_version: true` and becomes version n + 1 marked `after_send`. Contact details are refused
   * and so is a number with a unit, as the hook refuses them in model text.
   */
  async edit(actor: UserActor, runId: string, body: PatchDesignBrief): Promise<AiRun> {
    const run = await this.own(actor, runId);
    if (run.status !== 'done' || !run.output) throw new ApiError('INVALID_STATE');

    const issues = [
      ...checkBusinessRules(body.sections).filter((v) => CONTACT_RULES.has(v.rule)),
      ...measurementIssues(body.sections, '$.sections'),
    ];
    if (issues.length > 0) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: issues.map((i) => ({ path: i.path, rule: i.rule })),
      });
    }

    const versions = briefVersions(run.output);
    const latest = versions[versions.length - 1]!;
    const sections: DesignBriefSections = { ...latest.sections, ...body.sections };
    const now = new Date().toISOString();
    if (latest.sent_at) {
      if (body.new_version !== true) throw new ApiError('AI_BRIEF_LOCKED');
      versions.push({
        version: latest.version + 1,
        sections,
        edited_at: now,
        after_send: true,
        sent_at: null,
        conversation_id: null,
      });
    } else {
      versions[versions.length - 1] = { ...latest, sections, edited_at: now };
    }
    await this.db.sql`
      UPDATE ai_runs SET output = output || ${JSON.stringify({ versions })}::jsonb
       WHERE id = ${runId}`;
    return this.runs.get(actor, runId);
  }

  /**
   * Shares the latest version into a conversation (D-TB-30): the card is a snapshot of that version,
   * written with the message, and the version is marked sent (and so locked) in the same transaction.
   * Sending a version that was already sent sends it again; its content cannot change.
   */
  async share(actor: UserActor, runId: string, conversationId: string, key: string | undefined) {
    await this.gateway.preflight(actor, 'design_brief');
    const run = await this.own(actor, runId);
    if (run.status !== 'done' || !run.output) throw new ApiError('INVALID_STATE');
    const versions = briefVersions(run.output);
    const latest = versions[versions.length - 1]!;
    const roomType =
      (run.params.room_type as CreateDesignBrief['room_type'] | undefined) ?? 'other';
    const sentAt = new Date().toISOString();
    return this.conversations.shareBrief(
      actor,
      conversationId,
      {
        type: 'brief',
        run_id: run.id,
        version: latest.version,
        title: briefTitle(run.params),
        room_type: roomType,
        sections: latest.sections,
        sent_at: sentAt,
      },
      async (tx, info) => {
        versions[versions.length - 1] = {
          ...latest,
          sent_at: sentAt,
          conversation_id: info.conversationId,
        };
        await tx.execute(sql`
          UPDATE ai_runs SET output = output || ${JSON.stringify({ versions })}::jsonb
           WHERE id = ${runId}`);
      },
      key,
    );
  }
}
