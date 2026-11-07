import { Inject, Injectable } from '@nestjs/common';
import { figureTokens } from '@tatva/ai';
import {
  BUDGET_NOT_STATED,
  ClientBriefBody,
  ClientBriefSections,
  ClientUpdateBody,
  ClientUpdateDraft,
  PRO_TOOL_BODY,
  PRO_TOOL_CAPABILITY,
  ProBriefDraft,
  QuotationBody,
  QuotationDraft,
  quotationGaps,
  quotationTotals,
  type AiRun,
  type CreateProDocument,
  type DocumentCardPayload,
  type Message,
  type PatchProDocument,
  type ProDocument,
  type ProSharedBoard,
  type ProTool,
  type ProToolsStatus,
  type ProToolsUnavailable,
  type StartProDraft,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { AiRunsService } from '../ai/runs.service';
import { SharesService } from '../boards/shares.service';
import {
  counterpartState,
  loadConversation,
  sideOf,
  type ConversationRow,
} from '../conversations/conversation-views';
import { ConversationsService } from '../conversations/conversations.service';

/** At most this many items of one shared board reach a brief (as for the homeowner brief). */
const MAX_BOARD_ITEMS = 40;

interface DocumentRow {
  id: string;
  conversation_id: string;
  author_user_id: string;
  tool: ProTool;
  version: number;
  title: string;
  body: Record<string, unknown>;
  ai_run_id: string | null;
  made_with_ai: boolean;
  figures_removed: boolean;
  replaces_document_id: string | null;
  sent_message_id: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

const iso = (v: string | Date | null) => (v === null ? null : new Date(v).toISOString());

/** "Thu 12 Nov 2026" in India time, for a client update title. */
function dayLabel(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`;
}

const EMPTY_BRIEF: ClientBriefBody = {
  sections: {
    client: '',
    home: '',
    rooms: [],
    style: '',
    needs: [],
    must_keeps: '',
    budget_as_stated: '',
    open_questions: [],
  },
};

const EMPTY_QUOTATION: QuotationBody = {
  groups: [{ name: 'Items', lines: [] }],
  gst_mode: null,
  gst_rate_percent: null,
  inclusions: '',
  exclusions: '',
  terms: '',
  valid_until: null,
};

function briefText(s: ClientBriefSections): string {
  return [
    `Client: ${s.client}`,
    `Home: ${s.home}`,
    `Rooms: ${s.rooms.join(', ')}`,
    `Style: ${s.style}`,
    `Needs: ${s.needs.join('; ')}`,
    `Must keep: ${s.must_keeps}`,
  ].join('\n');
}

/**
 * Professional AI (TB-11, roadmap A10, D-TB-97 to D-TB-114). Three drafting tools inside one
 * conversation, for its verified professional only (D-TB-99). Runs go through the gateway (consent,
 * switch, limits, PII strip) and J-30 (grounding copy step and hooks). Documents are the professional's:
 * created from a done run or blank, edited, and sent as a `document` card after the review tick.
 * The AI reads the professional's notes and the boards shared in this conversation, never a message
 * (AI-07 option 2, D-TB-98).
 */
@Injectable()
export class ProToolsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
    private readonly shares: SharesService,
    private readonly conversations: ConversationsService,
  ) {}

  // -------------------------------------------------------------------------------------------
  // Who may use the tools

  private async conversation(actor: UserActor, id: string): Promise<ConversationRow> {
    const row = await loadConversation(this.db.db, id, actor.userId);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  /** Why the tools are not offered here, or null (D-TB-99). */
  private async refusal(
    actor: UserActor,
    row: ConversationRow,
  ): Promise<ProToolsUnavailable | null> {
    if (sideOf(row, actor.userId) !== 'professional') return 'not_professional';
    const [pro] = await this.db.sql<{ verification_status: string }[]>`
      SELECT verification_status::text FROM professionals WHERE id = ${row.professional_id}`;
    if (pro?.verification_status !== 'verified') return 'not_verified';
    if (row.blocked) return 'blocked';
    if (
      !['new', 'active'].includes(row.status) ||
      counterpartState(row, 'professional') !== 'active'
    )
      return 'conversation_closed';
    return null;
  }

  private async assertAvailable(actor: UserActor, row: ConversationRow) {
    const reason = await this.refusal(actor, row);
    if (reason) throw new ApiError('PRO_TOOLS_UNAVAILABLE', { reason });
  }

  /** The tool's switch is on (features.ai, its capability, not paused); consent is not needed here. */
  private async assertToolOn(actor: UserActor, tool: ProTool) {
    await this.gateway.assertEnabled();
    const status = await this.gateway.capabilityStatus(actor, PRO_TOOL_CAPABILITY[tool]);
    if (!status.enabled) throw new ApiError('AI_DISABLED', { reason: 'capability_off' });
  }

  private async sharedBoards(row: ConversationRow): Promise<ProSharedBoard[]> {
    const rows = await this.db.sql<{ board_id: string; name: string; item_count: number }[]>`
      SELECT b.id AS board_id, b.name, (SELECT count(*)::int FROM board_items bi WHERE bi.board_id = b.id) AS item_count
        FROM board_shares s
        JOIN boards b ON b.id = s.board_id
        JOIN users ou ON ou.id = b.owner_user_id
       WHERE s.conversation_id = ${row.id} AND s.kind = 'conversation' AND s.revoked_at IS NULL
         AND b.deleted_at IS NULL AND ou.status = 'active'
         AND b.owner_user_id IN (${row.homeowner_user_id}, ${row.pro_user_id})
       ORDER BY s.created_at DESC
       LIMIT 50`;
    return rows.map((r) => ({ board_id: r.board_id, name: r.name, item_count: r.item_count }));
  }

  async status(actor: UserActor, conversationId: string): Promise<ProToolsStatus> {
    const row = await this.conversation(actor, conversationId);
    const reason = await this.refusal(actor, row);
    const tool = async (t: ProTool) => {
      const s = await this.gateway.capabilityStatus(actor, PRO_TOOL_CAPABILITY[t]);
      return { ...s, enabled: s.enabled && reason === null };
    };
    const [client_brief, quotation, client_update] = await Promise.all([
      tool('client_brief'),
      tool('quotation'),
      tool('client_update'),
    ]);
    return {
      available: reason === null,
      reason,
      client_name: (row.ho_status === 'deleted' ? null : row.ho_name) ?? 'Your client',
      tools: { client_brief, quotation, client_update },
      shared_boards: reason === null ? await this.sharedBoards(row) : [],
    };
  }

  // -------------------------------------------------------------------------------------------
  // Drafts (runs)

  /** Board text the brief may read: name, notes, swatch names, labels and idea titles (D-TB-98). */
  private async boardText(
    actor: UserActor,
    conversationId: string,
    boardId: string,
  ): Promise<string> {
    const { board } = await this.shares.resolveShared(actor, conversationId, boardId);
    const items = await this.db.sql<
      {
        kind: string;
        note_text: string | null;
        label_text: string | null;
        item_note: string | null;
        swatch: { name?: string } | null;
        title: string | null;
      }[]
    >`
      SELECT kind::text, note_text, label_text, item_note, swatch, snapshot->>'title' AS title
        FROM board_items WHERE board_id = ${boardId}
       ORDER BY created_at DESC LIMIT ${MAX_BOARD_ITEMS}`;
    const words = items
      .flatMap((i) => [i.note_text, i.label_text, i.item_note, i.swatch?.name ?? null, i.title])
      .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
      .map((w) => w.trim().slice(0, 280));
    return `Board "${board.name}": ${words.length ? words.join('; ') : 'no notes'}`;
  }

  private async ownDocument(actor: UserActor, id: string): Promise<DocumentRow> {
    const [row] = await this.db.sql<DocumentRow[]>`
      SELECT id, conversation_id, author_user_id, tool::text AS tool, version, title, body, ai_run_id,
             made_with_ai, figures_removed, replaces_document_id, sent_message_id, sent_at, created_at, updated_at
        FROM pro_documents
       WHERE id = ${id} AND author_user_id = ${actor.userId} AND deleted_at IS NULL`;
    if (!row) throw new ApiError('PRO_DOCUMENT_NOT_FOUND');
    return row;
  }

  async startDraft(
    actor: UserActor,
    conversationId: string,
    tool: ProTool,
    body: StartProDraft,
  ): Promise<{ run: AiRun; replayed: boolean }> {
    const row = await this.conversation(actor, conversationId);
    await this.assertAvailable(actor, row);
    const notes = (body.notes ?? '').trim();
    const client = (row.ho_name ?? 'The client').trim();
    const lines: string[] = [`Tool: ${tool}`, `Client: ${client}`];
    const params: Record<string, unknown> = { conversation_id: row.id, tool };
    const invalid = (rule: string) =>
      new ApiError('VALIDATION_FAILED', { issues: [{ path: '$', rule }] });

    if (tool === 'client_brief') {
      const boards = [...new Set(body.board_ids ?? [])];
      if (!notes && boards.length === 0) throw invalid('nothing_chosen');
      lines.push('Notes:', notes || '(none)');
      for (const b of boards) lines.push(await this.boardText(actor, row.id, b));
      params.board_ids = boards;
    } else if (tool === 'quotation') {
      if (body.source_document_id) {
        const doc = await this.ownDocument(actor, body.source_document_id);
        if (doc.tool !== 'client_brief' || doc.conversation_id !== row.id)
          throw new ApiError('PRO_DOCUMENT_NOT_FOUND');
        const brief = ClientBriefBody.parse(doc.body);
        lines.push('Brief:', briefText(brief.sections));
        params.source_document_id = doc.id;
      } else if (!notes) throw invalid('nothing_chosen');
      if (notes) lines.push('Notes:', notes);
    } else {
      if (notes.length < 3) throw invalid('notes_required');
      lines.push(`Tone: ${body.tone ?? 'clear'}`, 'Notes:', notes);
      params.tone = body.tone ?? 'clear';
    }
    lines.push('End of notes');
    const userText = lines.join('\n');
    params.source_figures = [...new Set(figureTokens(userText))];

    const { runId, replayed } = await this.gateway.createRun(actor, {
      capability: PRO_TOOL_CAPABILITY[tool],
      inputFileIds: [],
      userText,
      params,
    });
    return { run: await this.runs.get(actor, runId), replayed };
  }

  // -------------------------------------------------------------------------------------------
  // Documents

  private toDocument(row: DocumentRow): ProDocument {
    const base = {
      id: row.id,
      conversation_id: row.conversation_id,
      version: row.version,
      title: row.title,
      made_with_ai: row.made_with_ai,
      figures_removed: row.figures_removed,
      ai_run_id: row.ai_run_id,
      replaces_document_id: row.replaces_document_id,
      sent_at: iso(row.sent_at),
      sent_message_id: row.sent_message_id,
      created_at: iso(row.created_at)!,
      updated_at: iso(row.updated_at)!,
    };
    if (row.tool === 'quotation') {
      const body = QuotationBody.parse(row.body);
      return {
        ...base,
        tool: 'quotation',
        body,
        totals: quotationTotals(body),
        gaps: quotationGaps(body),
      };
    }
    if (row.tool === 'client_brief')
      return { ...base, tool: 'client_brief', body: ClientBriefBody.parse(row.body) };
    return { ...base, tool: 'client_update', body: ClientUpdateBody.parse(row.body) };
  }

  /** The body a done run gives the document, with what the grounding step said. */
  private fromRun(
    tool: ProTool,
    output: unknown,
    clientName: string,
  ): { title: string; body: Record<string, unknown>; figuresRemoved: boolean } {
    if (tool === 'client_brief') {
      const d = ProBriefDraft.parse(output);
      return {
        title: `Brief for ${clientName}`.slice(0, 120),
        body: { sections: d.sections },
        figuresRemoved: d.flags.figures_removed,
      };
    }
    if (tool === 'quotation') {
      const d = QuotationDraft.parse(output);
      const body: QuotationBody = {
        ...EMPTY_QUOTATION,
        groups: d.groups.map((g) => ({
          name: g.name,
          lines: g.lines.map((l) => ({
            description: l.description,
            unit: l.unit,
            qty: null,
            rate_paise: null,
            to_be_confirmed: false,
          })),
        })),
      };
      return { title: d.title, body, figuresRemoved: d.flags.figures_removed };
    }
    const d = ClientUpdateDraft.parse(output);
    return {
      title: `Site update, ${dayLabel(new Date())}`,
      body: { text: d.text },
      figuresRemoved: d.flags.figures_removed,
    };
  }

  async createDocument(
    actor: UserActor,
    conversationId: string,
    body: CreateProDocument,
  ): Promise<{ document: ProDocument; created: boolean }> {
    const row = await this.conversation(actor, conversationId);
    await this.assertAvailable(actor, row);
    await this.assertToolOn(actor, body.tool);
    const client = (row.ho_name ?? 'your client').trim();

    let title: string;
    let docBody: Record<string, unknown>;
    let runId: string | null = null;
    let figuresRemoved = false;
    if (body.run_id) {
      const [existing] = await this.db.sql<{ id: string }[]>`
        SELECT id FROM pro_documents WHERE ai_run_id = ${body.run_id} AND author_user_id = ${actor.userId}`;
      if (existing)
        return {
          document: this.toDocument(await this.ownDocument(actor, existing.id)),
          created: false,
        };
      const [run] = await this.db.sql<
        { capability: string; status: string; output: unknown; params: Record<string, unknown> }[]
      >`
        SELECT capability::text, status::text, output, params FROM ai_runs
         WHERE id = ${body.run_id} AND user_id = ${actor.userId} AND deleted_at IS NULL`;
      if (
        !run ||
        run.capability !== PRO_TOOL_CAPABILITY[body.tool] ||
        run.params.conversation_id !== row.id
      )
        throw new ApiError('AI_RUN_NOT_FOUND');
      if (run.status !== 'done' || !run.output) throw new ApiError('INVALID_STATE');
      ({ title, body: docBody, figuresRemoved } = this.fromRun(body.tool, run.output, client));
      runId = body.run_id;
    } else if (body.tool === 'client_brief') {
      title = `Brief for ${client}`.slice(0, 120);
      docBody = EMPTY_BRIEF;
    } else if (body.tool === 'quotation') {
      title = 'Quotation';
      docBody = EMPTY_QUOTATION;
    } else {
      title = `Site update, ${dayLabel(new Date())}`;
      docBody = { text: (body.notes ?? '').trim() };
    }

    const [inserted] = await this.db.sql<DocumentRow[]>`
      INSERT INTO pro_documents (conversation_id, author_user_id, tool, title, body, ai_run_id, made_with_ai, figures_removed)
      VALUES (${row.id}, ${actor.userId}, ${body.tool}::pro_tool, ${title}, ${JSON.stringify(docBody)}::jsonb,
              ${runId}, ${runId !== null}, ${figuresRemoved})
      ON CONFLICT (ai_run_id) WHERE ai_run_id IS NOT NULL DO NOTHING
      RETURNING id`;
    if (!inserted) {
      const [again] = await this.db.sql<{ id: string }[]>`
        SELECT id FROM pro_documents WHERE ai_run_id = ${runId}`;
      return {
        document: this.toDocument(await this.ownDocument(actor, again!.id)),
        created: false,
      };
    }
    return { document: this.toDocument(await this.ownDocument(actor, inserted.id)), created: true };
  }

  async list(actor: UserActor, conversationId: string): Promise<ProDocument[]> {
    await this.conversation(actor, conversationId);
    const rows = await this.db.sql<DocumentRow[]>`
      SELECT id, conversation_id, author_user_id, tool::text AS tool, version, title, body, ai_run_id,
             made_with_ai, figures_removed, replaces_document_id, sent_message_id, sent_at, created_at, updated_at
        FROM pro_documents
       WHERE conversation_id = ${conversationId} AND author_user_id = ${actor.userId} AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT 100`;
    return rows.map((r) => this.toDocument(r));
  }

  async get(actor: UserActor, id: string): Promise<ProDocument> {
    return this.toDocument(await this.ownDocument(actor, id));
  }

  async patch(actor: UserActor, id: string, patch: PatchProDocument): Promise<ProDocument> {
    const doc = await this.ownDocument(actor, id);
    if (doc.sent_at) throw new ApiError('PRO_DOCUMENT_LOCKED');
    let body = doc.body;
    if (patch.body !== undefined) {
      const parsed = PRO_TOOL_BODY[doc.tool].safeParse(patch.body);
      if (!parsed.success)
        throw new ApiError('VALIDATION_FAILED', {
          issues: parsed.error.issues.map((i) => ({
            path: ['$', 'body', ...i.path.map(String)].join('.'),
            rule: i.code,
          })),
        });
      body = parsed.data;
    }
    await this.db.sql`
      UPDATE pro_documents SET title = ${patch.title ?? doc.title}, body = ${JSON.stringify(body)}::jsonb
       WHERE id = ${id} AND sent_at IS NULL`;
    return this.get(actor, id);
  }

  async remove(actor: UserActor, id: string): Promise<void> {
    await this.ownDocument(actor, id);
    await this.db.sql`UPDATE pro_documents SET deleted_at = now() WHERE id = ${id}`;
  }

  async newVersion(actor: UserActor, id: string): Promise<ProDocument> {
    const doc = await this.ownDocument(actor, id);
    if (!doc.sent_at) throw new ApiError('INVALID_STATE');
    const row = await this.conversation(actor, doc.conversation_id);
    await this.assertAvailable(actor, row);
    const version = Math.min(99, doc.version + 1);
    const title = doc.title.replace(/, version \d+$/, '').slice(0, 105) + `, version ${version}`;
    const [inserted] = await this.db.sql<{ id: string }[]>`
      INSERT INTO pro_documents (conversation_id, author_user_id, tool, version, title, body, made_with_ai,
                                 figures_removed, replaces_document_id)
      VALUES (${doc.conversation_id}, ${actor.userId}, ${doc.tool}::pro_tool, ${version}, ${title},
              ${JSON.stringify(doc.body)}::jsonb, ${doc.made_with_ai}, ${doc.figures_removed}, ${doc.id})
      RETURNING id`;
    return this.get(actor, inserted!.id);
  }

  /** What still stops a send, by tool (D-TB-105); empty when it can go. */
  private gaps(doc: DocumentRow): string[] {
    if (doc.tool === 'quotation') return quotationGaps(QuotationBody.parse(doc.body));
    if (doc.tool === 'client_update')
      return ClientUpdateBody.parse(doc.body).text.trim() ? [] : ['empty'];
    const s = ClientBriefBody.parse(doc.body).sections;
    const filled =
      [s.client, s.home, s.style, s.must_keeps].some((t) => t.trim()) ||
      s.rooms.length + s.needs.length + s.open_questions.length > 0;
    return filled ? [] : ['empty'];
  }

  async send(
    actor: UserActor,
    id: string,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    const doc = await this.ownDocument(actor, id);
    const row = await this.conversation(actor, doc.conversation_id);
    await this.assertAvailable(actor, row);
    await this.assertToolOn(actor, doc.tool);
    if (doc.sent_at && !key) throw new ApiError('PRO_DOCUMENT_LOCKED');
    const gaps = this.gaps(doc);
    if (gaps.length) throw new ApiError('PRO_DOCUMENT_INCOMPLETE', { gaps });

    const [pro] = await this.db.sql<{ display_name: string; business_name: string | null }[]>`
      SELECT display_name, business_name FROM professionals WHERE id = ${row.professional_id}`;
    const common = {
      type: 'document' as const,
      document_id: doc.id,
      version: doc.version,
      title: doc.title,
      author_name: (pro?.display_name ?? row.display_name).slice(0, 80),
      business_name: pro?.business_name?.slice(0, 120) ?? null,
      made_with_ai: doc.made_with_ai,
      sent_at: new Date().toISOString(),
    };
    let snapshot: DocumentCardPayload;
    if (doc.tool === 'quotation') {
      const body = QuotationBody.parse(doc.body);
      snapshot = { ...common, tool: 'quotation', body, totals: quotationTotals(body) };
    } else if (doc.tool === 'client_brief') {
      const body = ClientBriefBody.parse(doc.body);
      // D-TB-114: an empty budget is sent as the fixed line, never left blank.
      const sections = {
        ...body.sections,
        budget_as_stated: body.sections.budget_as_stated.trim() || BUDGET_NOT_STATED,
      };
      snapshot = { ...common, tool: 'client_brief', body: { sections } };
    } else {
      snapshot = { ...common, tool: 'client_update', body: ClientUpdateBody.parse(doc.body) };
    }

    return this.conversations.shareDocument(
      actor,
      row.id,
      snapshot,
      async (tx, messageId) => {
        const updated = (await tx.execute(sql`
          UPDATE pro_documents SET sent_at = now(), sent_message_id = ${messageId},
                 body = ${JSON.stringify(snapshot.body)}::jsonb
           WHERE id = ${doc.id} AND sent_at IS NULL
          RETURNING id`)) as unknown as { id: string }[];
        if (updated.length === 0) throw new ApiError('PRO_DOCUMENT_LOCKED');
      },
      key,
    );
  }
}
