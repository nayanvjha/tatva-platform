import { Inject, Injectable } from '@nestjs/common';
import {
  QuotationBody,
  QUOTE_ACCEPT_WORDING_VERSION,
  quotationTotals,
  quoteAcceptWording,
  RateCategory,
  type LinkPlanQuote,
  type PlanQuoteLink,
  type PlanQuoteList,
  type QuotationTotals,
  type QuoteAcceptance,
  type QuoteCompare,
} from '@tatva/contracts';
import { planQuoteSnapshot } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import {
  IdempotencyService,
  requestHash,
  type IdempotentResult,
} from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { blockedBetween, type Runner } from '../conversations/conversation-views';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { PlansService } from '../plans/plans.service';
import { ApprovalsService } from '../projects/approvals.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { todayIndia } from './rate-cards.service';

interface LinkRow {
  id: string;
  plan_id: string;
  plan_version: number;
  pro_document_id: string | null;
  pro_document_version: number;
  conversation_id: string;
  professional_id: string;
  professional_name_snapshot: string;
  title_snapshot: string;
  body_snapshot: QuotationBody;
  totals_snapshot: QuotationTotals;
  made_with_ai: boolean;
  figures_removed: boolean;
  snapshot_hash: string;
  status: PlanQuoteLink['status'];
  accepted_at: string | Date | null;
  created_at: string | Date;
  document_removed: boolean;
  newer_document_id: string | null;
  plan_title: string;
}

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

/** The hash a link carries: the copied title, version, body and totals (canonical JSON). */
export function quoteSnapshotHash(s: {
  title: string;
  version: number;
  body: QuotationBody;
  totals: QuotationTotals;
}): string {
  return requestHash(s);
}

/**
 * DS-058 items 7 to 11 run by BF-131: vendor quotes linked to a plan version. A homeowner links a
 * quotation a professional sent in one of the homeowner's own conversations; the body and totals
 * are copied as sent (the professional's figures, never changed; totals from `quotationTotals`).
 * Compare shows up to `limits.plan_quotes.compare_max` side by side with the plan's own
 * quantities. Accepting is the owner's own action from their own session: an append-only record
 * with the fixed wording; it moves no money and is not a contract. Every route answers 404 while
 * `features.plan_quotes` is off, and the web keeps these hidden until SD-01 and BF-140.
 * Not written here: notifications to the professional (Found, not done in the record).
 * W0.02 (I16): a quote is accepted only for the plan's current version; a stale accept is refused
 * with 409 `QUOTE_STALE`, and the refusal, every accept and every withdraw write one audit row (the
 * refusal also one in-app notice to the owner) in the same transaction, committed before the 409.
 * Link and accept store the member's name (`linked_by_name_snapshot`, `by_name_snapshot`, 0090).
 */
@Injectable()
export class PlanQuotesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly settings: SettingsService,
    private readonly idempotency: IdempotencyService,
    private readonly plans: PlansService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly approvals: ApprovalsService,
  ) {}

  /** W0.04: the owner's decision on a linked quote, in the approvals record (scope commercial). */
  private recordQuote(
    tx: Runner,
    me: string,
    plan: { id: string; project_id: string | null },
    row: { plan_version: number; snapshot_hash: string },
    quoteId: string,
    decision: 'approved' | 'withdrawn',
    wording: string,
  ) {
    return this.approvals.record(tx, {
      homeProjectId: plan.project_id,
      subjectKind: 'plan_quote',
      subjectId: quoteId,
      subjectVersion: Number(row.plan_version),
      subjectRefId: plan.id,
      scope: 'commercial',
      decision,
      snapshot: planQuoteSnapshot({
        quote_id: quoteId,
        plan_id: plan.id,
        plan_version: row.plan_version,
        snapshot_hash: row.snapshot_hash,
      }),
      approverUserId: me,
      approverRole: 'homeowner',
      wordingVersion: QUOTE_ACCEPT_WORDING_VERSION,
      wording,
      pins: { plan: { plan_id: plan.id, version: Number(row.plan_version) } },
      same: 'skip',
    });
  }

  private get db() {
    return this.handle.db;
  }

  private async assertOn(): Promise<void> {
    await this.plans.assertOn();
    const flag = await this.settings.get(SETTING.planQuotes.key, SETTING.planQuotes.schema);
    if (!flag.enabled) throw new ApiError('NOT_FOUND');
  }

  /** The plan, owned by the actor and not deleted; 404 otherwise. */
  private async ownedPlan(runner: Runner, me: string, planId: string, lock = false) {
    const [row] = (await runner.execute(sql`
      SELECT id, title, current_version, project_id FROM home_plans
       WHERE id = ${planId} AND owner_user_id = ${me} AND deleted_at IS NULL
       ${lock ? sql`FOR UPDATE` : sql``}`)) as unknown as {
      id: string;
      title: string;
      current_version: number;
      project_id: string | null;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async links(runner: Runner, planId: string, where = sql`TRUE`): Promise<LinkRow[]> {
    return (await runner.execute(sql`
      SELECT q.id, q.plan_id, q.plan_version, q.pro_document_id, q.pro_document_version,
             q.conversation_id, q.professional_id, q.professional_name_snapshot, q.title_snapshot,
             q.body_snapshot, q.totals_snapshot, q.made_with_ai, q.figures_removed, q.snapshot_hash,
             q.status, q.accepted_at, q.created_at, p.title AS plan_title,
             (d.id IS NULL OR d.deleted_at IS NOT NULL) AS document_removed,
             (SELECT n.id FROM pro_documents n
               WHERE n.replaces_document_id = q.pro_document_id AND n.sent_at IS NOT NULL
                 AND n.deleted_at IS NULL
               ORDER BY n.version DESC LIMIT 1) AS newer_document_id
        FROM plan_quotes q
        JOIN home_plans p ON p.id = q.plan_id
        LEFT JOIN pro_documents d ON d.id = q.pro_document_id
       WHERE q.plan_id = ${planId} AND q.status <> 'unlinked' AND ${where}
       ORDER BY q.created_at DESC, q.id
       LIMIT 100`)) as unknown as LinkRow[];
  }

  private toLink(r: LinkRow): PlanQuoteLink {
    return {
      id: r.id,
      plan_id: r.plan_id,
      plan_version: r.plan_version,
      pro_document_id: r.pro_document_id,
      pro_document_version: r.pro_document_version,
      conversation_id: r.conversation_id,
      professional_id: r.professional_id,
      professional_name: r.professional_name_snapshot,
      title: r.title_snapshot,
      body: r.body_snapshot,
      totals: r.totals_snapshot,
      made_with_ai: r.made_with_ai,
      figures_removed: r.figures_removed,
      snapshot_hash: r.snapshot_hash,
      status: r.status,
      document_removed: r.document_removed,
      newer_document_id: r.newer_document_id,
      linked_at: iso(r.created_at),
      accepted_at: r.accepted_at ? iso(r.accepted_at) : null,
    };
  }

  private async one(runner: Runner, planId: string, linkId: string): Promise<LinkRow> {
    const [row] = await this.links(runner, planId, sql`q.id = ${linkId}::uuid`);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  async list(actor: UserActor, planId: string): Promise<PlanQuoteList> {
    await this.assertOn();
    await this.ownedPlan(this.db, actor.userId, planId);
    return { data: (await this.links(this.db, planId)).map((r) => this.toLink(r)) };
  }

  /** `POST /plans/:id/quotes`: link a sent quotation from the owner's own conversation. */
  async link(
    actor: UserActor,
    planId: string,
    body: LinkPlanQuote,
    key: string | undefined,
  ): Promise<IdempotentResult<PlanQuoteLink>> {
    await this.assertOn();
    const limits = await this.settings.get(
      SETTING.planQuoteLimits.key,
      SETTING.planQuoteLimits.schema,
    );
    return this.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: actor.userId, scope: 'POST /plans/:id/quotes', key, body: { planId, ...body } },
        async () => {
          const plan = await this.ownedPlan(tx, actor.userId, planId, true);
          const [version] = (await tx.execute(sql`
            SELECT 1 AS ok FROM home_plan_versions
             WHERE plan_id = ${planId} AND version = ${body.plan_version}`)) as unknown as {
            ok: number;
          }[];
          if (!version) throw new ApiError('NOT_FOUND');
          // Only a sent quotation in a conversation the owner is part of; anything else is 404.
          const [doc] = (await tx.execute(sql`
            SELECT d.id, d.version, d.title, d.body, d.made_with_ai, d.figures_removed,
                   d.replaces_document_id, c.id AS conversation_id, c.professional_id,
                   pr.display_name, pr.user_id AS pro_user_id
              FROM pro_documents d
              JOIN conversations c ON c.id = d.conversation_id
              JOIN professionals pr ON pr.id = c.professional_id
             WHERE d.id = ${body.pro_document_id} AND d.tool = 'quotation'
               AND d.sent_at IS NOT NULL AND d.deleted_at IS NULL
               AND c.homeowner_user_id = ${actor.userId}`)) as unknown as {
            id: string;
            version: number;
            title: string;
            body: unknown;
            made_with_ai: boolean;
            figures_removed: boolean;
            replaces_document_id: string | null;
            conversation_id: string;
            professional_id: string;
            display_name: string;
            pro_user_id: string;
          }[];
          if (!doc) throw new ApiError('NOT_FOUND');
          if (await blockedBetween(tx, actor.userId, doc.pro_user_id))
            throw new ApiError('BLOCKED');
          const parsed = QuotationBody.safeParse(doc.body);
          if (!parsed.success) throw new ApiError('NOT_FOUND');
          const live = (await tx.execute(sql`
            SELECT id, pro_document_id, status FROM plan_quotes
             WHERE plan_id = ${planId} AND status IN ('linked', 'accepted')`)) as unknown as {
            id: string;
            pro_document_id: string | null;
            status: string;
          }[];
          if (live.some((l) => l.pro_document_id === doc.id))
            throw new ApiError('PLAN_QUOTE_LINKED');
          if (live.length >= limits.links_per_plan)
            throw new ApiError('PLAN_QUOTE_STATE', { reason: 'limit' });
          // A newer version supersedes the link of the version it replaces (DS-058 item 8).
          const older = await this.olderVersions(tx, doc.replaces_document_id);
          const replaced = live.filter((l) => l.pro_document_id && older.has(l.pro_document_id));
          if (replaced.some((l) => l.status === 'accepted'))
            throw new ApiError('PLAN_QUOTE_STATE', { reason: 'withdraw_first' });
          for (const l of replaced)
            await tx.execute(sql`UPDATE plan_quotes SET status = 'superseded' WHERE id = ${l.id}`);
          const totals = quotationTotals(parsed.data);
          const hash = quoteSnapshotHash({
            title: doc.title,
            version: doc.version,
            body: parsed.data,
            totals,
          });
          const [row] = (await tx.execute(sql`
            INSERT INTO plan_quotes (plan_id, plan_version, pro_document_id, pro_document_version,
                                     conversation_id, professional_id, professional_name_snapshot,
                                     title_snapshot, body_snapshot, totals_snapshot, made_with_ai,
                                     figures_removed, snapshot_hash, linked_by_user_id,
                                     linked_by_name_snapshot)
            VALUES (${plan.id}, ${body.plan_version}, ${doc.id}, ${doc.version},
                    ${doc.conversation_id}, ${doc.professional_id}, ${doc.display_name.slice(0, 120)},
                    ${doc.title}, ${JSON.stringify(parsed.data)}::jsonb, ${JSON.stringify(totals)}::jsonb,
                    ${doc.made_with_ai}, ${doc.figures_removed}, ${hash}, ${actor.userId},
                    (SELECT left(nullif(btrim(name), ''), 120) FROM users WHERE id = ${actor.userId}))
            RETURNING id`)) as unknown as { id: string }[];
          return {
            status: 201,
            resourceType: 'plan_quote',
            resourceId: row!.id,
            body: this.toLink(await this.one(tx, planId, row!.id)),
          };
        },
        async (_type, id) => this.toLink(await this.one(tx, planId, id)),
      ),
    );
  }

  /** Every earlier version a document replaces, by its `replaces_document_id` chain. */
  private async olderVersions(runner: Runner, first: string | null): Promise<Set<string>> {
    const out = new Set<string>();
    let next = first;
    while (next && !out.has(next) && out.size < 99) {
      out.add(next);
      const [row] = (await runner.execute(sql`
        SELECT replaces_document_id FROM pro_documents WHERE id = ${next}`)) as unknown as {
        replaces_document_id: string | null;
      }[];
      next = row?.replaces_document_id ?? null;
    }
    return out;
  }

  /** `DELETE /plans/:id/quotes/:linkId`: unlink; an accepted quote is withdrawn first (409). */
  async unlink(actor: UserActor, planId: string, linkId: string): Promise<void> {
    await this.assertOn();
    await this.db.transaction(async (tx) => {
      await this.ownedPlan(tx, actor.userId, planId, true);
      const row = await this.one(tx, planId, linkId);
      if (row.status === 'accepted') throw new ApiError('PLAN_QUOTE_STATE', { reason: 'accepted' });
      await tx.execute(sql`UPDATE plan_quotes SET status = 'unlinked' WHERE id = ${linkId}::uuid`);
    });
  }

  /** `GET /plans/:id/quotes/compare?ids=`: the quotes side by side with the plan's quantities. */
  async compare(actor: UserActor, planId: string, ids: string[]): Promise<QuoteCompare> {
    await this.assertOn();
    const limits = await this.settings.get(
      SETTING.planQuoteLimits.key,
      SETTING.planQuoteLimits.schema,
    );
    const unique = [...new Set(ids)];
    if (unique.length > limits.compare_max)
      throw new ApiError('VALIDATION_FAILED', { field: 'ids', max: limits.compare_max });
    await this.ownedPlan(this.db, actor.userId, planId);
    const rows = await this.links(
      this.db,
      planId,
      sql`q.id IN (${sql.join(
        unique.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    );
    if (rows.length !== unique.length) throw new ApiError('NOT_FOUND');
    const version = Math.max(...rows.map((r) => r.plan_version));
    const { boq } = await this.plans.boq(actor, planId, { version });
    const sums = new Map<string, QuoteCompare['boq'][number]>();
    for (const l of [...boq.rooms.flatMap((r) => r.lines), ...boq.home_lines]) {
      const cat = RateCategory.safeParse(l.category);
      if (!cat.success) continue;
      const k = `${cat.data}|${l.unit}`;
      const s = sums.get(k) ?? { category: cat.data, unit: l.unit, quantity: 0 };
      s.quantity = Math.round((s.quantity + l.quantity) * 100) / 100;
      sums.set(k, s);
    }
    const order = new Map(unique.map((id, i) => [id, i]));
    return {
      plan_id: planId,
      quotes: rows
        .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
        .map((r) => ({
          link_id: r.id,
          professional_name: r.professional_name_snapshot,
          title: r.title_snapshot,
          plan_version: r.plan_version,
          groups: r.body_snapshot.groups.map((g) => ({
            name: g.name,
            lines: g.lines.map((l) => ({
              description: l.description,
              unit: l.unit,
              qty: l.qty,
              rate_paise: l.rate_paise,
              amount_paise:
                l.to_be_confirmed || l.qty === null || l.rate_paise === null
                  ? null
                  : Math.round(l.qty * l.rate_paise),
              to_be_confirmed: l.to_be_confirmed,
            })),
          })),
          totals: r.totals_snapshot,
          gst_mode: r.body_snapshot.gst_mode,
          gst_rate_percent: r.body_snapshot.gst_rate_percent,
          valid_until: r.body_snapshot.valid_until,
          status: r.status,
        })),
      boq: [...sums.values()],
    };
  }

  /** `POST .../accept`: the owner's own recorded choice. No money moves; not a contract. */
  async accept(actor: UserActor, planId: string, linkId: string): Promise<QuoteAcceptance> {
    await this.assertOn();
    const out = await this.db.transaction(async (tx) => {
      // The plan row is locked FOR UPDATE, so a save that moves current_version cannot interleave.
      const plan = await this.ownedPlan(tx, actor.userId, planId, true);
      const row = await this.one(tx, planId, linkId);
      if (row.status !== 'linked') throw new ApiError('PLAN_QUOTE_STATE', { reason: row.status });
      if (row.plan_version !== plan.current_version) {
        const stale = { quote_version: row.plan_version, current_version: plan.current_version };
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: actor.userId },
          action: 'plan_quote.accept_refused_stale',
          entityType: 'plan_quote',
          entityId: linkId,
          after: { plan_id: planId, ...stale },
        });
        await this.notifications.emit(tx, {
          userId: actor.userId,
          copy: NTF.planQuoteStale(stale.quote_version, stale.current_version, planId),
          entity: { type: 'home_plan', id: planId },
          dedupeKey: `planquote:${linkId}:stale:${stale.current_version}`,
          actorUserId: actor.userId,
        });
        // Returned, not thrown, so the audit row and the notice commit with the refusal.
        return { stale } as const;
      }
      const until = row.body_snapshot.valid_until;
      if (until && until < todayIndia())
        throw new ApiError('PLAN_QUOTE_STATE', { reason: 'expired' });
      const [other] = (await tx.execute(sql`
        SELECT 1 AS ok FROM plan_quotes
         WHERE plan_id = ${planId} AND plan_version = ${row.plan_version} AND status = 'accepted'`)) as unknown as {
        ok: number;
      }[];
      if (other) throw new ApiError('PLAN_QUOTE_STATE', { reason: 'another_accepted' });
      const sentOn = await this.sentOn(tx, row.pro_document_id, row.created_at);
      const wording = quoteAcceptWording({
        professional: row.professional_name_snapshot,
        date: sentOn,
        plan: plan.title,
        version: row.plan_version,
      });
      await tx.execute(sql`
        UPDATE plan_quotes SET status = 'accepted', accepted_at = now() WHERE id = ${linkId}::uuid`);
      const [acc] = (await tx.execute(sql`
        INSERT INTO plan_quote_acceptances (quote_id, action, by_user_id, wording_version, wording,
                                            snapshot_hash, by_name_snapshot)
        VALUES (${linkId}::uuid, 'accepted', ${actor.userId}, ${QUOTE_ACCEPT_WORDING_VERSION},
                ${wording}, ${row.snapshot_hash},
                (SELECT left(nullif(btrim(name), ''), 120) FROM users WHERE id = ${actor.userId}))
        RETURNING at`)) as unknown as { at: string | Date }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'plan_quote.accepted',
        entityType: 'plan_quote',
        entityId: linkId,
        after: {
          plan_id: planId,
          plan_version: row.plan_version,
          current_version: plan.current_version,
        },
      });
      await this.recordQuote(tx, actor.userId, plan, row, linkId, 'approved', wording);
      const accepted: QuoteAcceptance = {
        quote_id: linkId,
        action: 'accepted',
        at: iso(acc!.at),
        wording_version: QUOTE_ACCEPT_WORDING_VERSION,
        snapshot_hash: row.snapshot_hash,
        wording,
      };
      return { accepted } as const;
    });
    if ('stale' in out) throw new ApiError('QUOTE_STALE', out.stale);
    return out.accepted;
  }

  /** The date the quotation was sent (`YYYY-MM-DD`), or the link date if the document is gone. */
  private async sentOn(runner: Runner, docId: string | null, linked: string | Date) {
    if (docId) {
      const [d] = (await runner.execute(sql`
        SELECT to_char(sent_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS on
          FROM pro_documents WHERE id = ${docId}`)) as unknown as { on: string | null }[];
      if (d?.on) return d.on;
    }
    return iso(linked).slice(0, 10);
  }

  /** `POST .../withdraw-acceptance`: also recorded; the quote reads as linked again. */
  async withdraw(actor: UserActor, planId: string, linkId: string): Promise<QuoteAcceptance> {
    await this.assertOn();
    return this.db.transaction(async (tx) => {
      const plan = await this.ownedPlan(tx, actor.userId, planId, true);
      const row = await this.one(tx, planId, linkId);
      if (row.status !== 'accepted') throw new ApiError('PLAN_QUOTE_STATE', { reason: row.status });
      await tx.execute(sql`
        UPDATE plan_quotes SET status = 'linked', accepted_at = NULL WHERE id = ${linkId}::uuid`);
      const [acc] = (await tx.execute(sql`
        INSERT INTO plan_quote_acceptances (quote_id, action, by_user_id, wording_version,
                                            snapshot_hash, by_name_snapshot)
        VALUES (${linkId}::uuid, 'withdrawn', ${actor.userId}, ${QUOTE_ACCEPT_WORDING_VERSION},
                ${row.snapshot_hash},
                (SELECT left(nullif(btrim(name), ''), 120) FROM users WHERE id = ${actor.userId}))
        RETURNING at`)) as unknown as { at: string | Date }[];
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'plan_quote.withdrawn',
        entityType: 'plan_quote',
        entityId: linkId,
        after: {
          plan_id: planId,
          plan_version: row.plan_version,
          current_version: plan.current_version,
        },
      });
      await this.recordQuote(tx, actor.userId, plan, row, linkId, 'withdrawn', '');
      return {
        quote_id: linkId,
        action: 'withdrawn',
        at: iso(acc!.at),
        wording_version: QUOTE_ACCEPT_WORDING_VERSION,
        snapshot_hash: row.snapshot_hash,
        wording: '',
      };
    });
  }
}
