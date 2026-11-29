import { Inject, Injectable } from '@nestjs/common';
import {
  EVENT_SCHEMA_VERSION,
  SERVER_EVENT_PROPS,
  type AiCapability,
  type CreditBalance,
  type CreditGrantCreate,
  type CreditLedgerEntry,
  type CreditLedgerPage,
  type CreditPrice,
  type CreditPriceUpdate,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { TransactionSql } from 'postgres';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** The pool or a postgres.js transaction (the gateway's `db.sql.begin`); both take tagged queries. */
type PgTx = DbHandle['sql'] | TransactionSql<Record<string, unknown>>;
const q = (tx: PgTx) => tx as DbHandle['sql'];

interface LedgerRow {
  id: string;
  kind: CreditLedgerEntry['kind'];
  amount: number;
  balance_after: number;
  capability: AiCapability | null;
  ai_run_id: string | null;
  reason: string | null;
  created_at: Date | string;
}

const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : new Date(d).toISOString());

/**
 * G-24 (D-G-10 default; 13_BACKEND section 9): credit balances, the price check before a run, staff
 * grants and prices. The charge itself is written by the worker in the same transaction that ends
 * the run (`apps/worker/src/ai/credits.ts`), so a run that stores nothing is never charged.
 * "Held" credits are the prices of the member's runs still going: a new run can use only
 * `balance - held`, so two runs at once can never take the balance below zero.
 */
@Injectable()
export class CreditsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  async enabled(): Promise<boolean> {
    const s = await this.settings.getOptional(
      SETTING.creditsFeatures.key,
      SETTING.creditsFeatures.schema,
    );
    return s?.enabled === true;
  }

  /** The price of a capability in credits (0: free; no row means free). */
  async priceOf(capability: AiCapability, tx: PgTx = this.db.sql): Promise<number> {
    const [row] = await q(tx)<{ credits: number }[]>`
      SELECT credits FROM credit_prices WHERE capability = ${capability}::ai_capability`;
    return row?.credits ?? 0;
  }

  async balance(userId: string): Promise<CreditBalance> {
    const [row] = await this.db.sql<{ balance: number | null; held: number }[]>`
      SELECT (SELECT balance FROM credit_accounts WHERE user_id = ${userId}) AS balance,
             coalesce((SELECT sum(credit_price) FROM ai_runs
                        WHERE user_id = ${userId} AND status IN ('queued', 'running', 'partial')
                          AND credit_price IS NOT NULL), 0)::int AS held`;
    const balance = row?.balance ?? 0;
    const held = row?.held ?? 0;
    const priced = await this.db.sql<{ capability: AiCapability; credits: number }[]>`
      SELECT capability::text AS capability, credits FROM credit_prices WHERE credits > 0`;
    const prices = Object.fromEntries(
      priced.map((p) => [p.capability, p.credits]),
    ) as CreditBalance['prices'];
    return { balance, held, available: balance - held, enabled: await this.enabled(), prices };
  }

  /**
   * Inside the gateway's create transaction: lock the member's account, refuse when the available
   * balance is below the price, and return the price to store on the run (null when credits are off
   * or the capability is free). A starter grant, when the setting has one, is given once here.
   */
  async checkForRun(t: PgTx, userId: string, capability: AiCapability): Promise<number | null> {
    const tx = q(t);
    if (!(await this.enabled())) return null;
    const price = await this.priceOf(capability, tx);
    if (price === 0) return null;
    await tx`INSERT INTO credit_accounts (user_id) VALUES (${userId}) ON CONFLICT (user_id) DO NOTHING`;
    const [acct] = await tx<{ balance: number }[]>`
      SELECT balance FROM credit_accounts WHERE user_id = ${userId} FOR UPDATE`;
    let balance = acct?.balance ?? 0;
    const starter =
      (await this.settings.getOptional(SETTING.credits.key, SETTING.credits.schema))
        ?.starter_grant ?? 0;
    if (starter > 0) {
      const given = await tx<{ balance_after: number }[]>`
        INSERT INTO credit_ledger (user_id, kind, amount, balance_after, idempotency_key)
        VALUES (${userId}, 'starter', ${starter}, ${balance + starter}, 'starter')
        ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING balance_after`;
      if (given.length) {
        balance += starter;
        await tx`UPDATE credit_accounts SET balance = ${balance} WHERE user_id = ${userId}`;
        // G-24 gap: the starter grant as a system event, written in this postgres.js transaction
        // (the events service takes the Drizzle one). Never forwarded, like the worker's own events.
        const props = SERVER_EVENT_PROPS.credits_granted.parse({
          user_id: userId,
          kind: 'starter',
          amount: starter,
        });
        await tx`
          INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id, entity_id,
                                        props, occurred_at, forward_state)
          VALUES (gen_random_uuid(), 'credits_granted', ${EVENT_SCHEMA_VERSION.credits_granted}, 'server', 'system',
                  ${userId}, NULL, ${JSON.stringify(props)}::jsonb, now(), 'never')`;
      }
    }
    const [h] = await tx<{ held: number }[]>`
      SELECT coalesce(sum(credit_price), 0)::int AS held FROM ai_runs
       WHERE user_id = ${userId} AND status IN ('queued', 'running', 'partial') AND credit_price IS NOT NULL`;
    const available = balance - (h?.held ?? 0);
    if (available < price)
      throw new ApiError('INSUFFICIENT_CREDITS', { price, available, balance });
    return price;
  }

  async ledger(
    userId: string,
    cursor: string | undefined,
    limit: number,
    staffView = false,
  ): Promise<CreditLedgerPage> {
    const [at, id] = cursor ? decodeCursor(cursor) : [null, null];
    const rows = await this.db.sql<LedgerRow[]>`
      SELECT id, kind, amount, balance_after, capability::text AS capability, ai_run_id, reason, created_at
        FROM credit_ledger
       WHERE user_id = ${userId}
         ${at && id ? this.db.sql`AND (created_at, id) < (${at}::timestamptz, ${id}::uuid)` : this.db.sql``}
       ORDER BY created_at DESC, id DESC
       LIMIT ${limit + 1}`;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      data: page.map((r) => ({
        id: r.id,
        kind: r.kind,
        amount: r.amount,
        balance_after: r.balance_after,
        capability: r.capability,
        ai_run_id: r.ai_run_id,
        // A staff reason is for staff; the member sees what happened, not the note.
        reason: staffView ? r.reason : null,
        created_at: iso(r.created_at),
      })),
      next_cursor: rows.length > limit && last ? encodeCursor(iso(last.created_at), last.id) : null,
    };
  }

  /** Super admin only (route matrix row 105); C1 reason; audited in the same transaction. */
  async grant(
    staff: StaffActor,
    userId: string,
    body: CreditGrantCreate,
    reason: string,
    key: string,
  ): Promise<CreditBalance> {
    const [user] = await this.db.sql<
      { id: string }[]
    >`SELECT id FROM users WHERE id = ${userId} AND deleted_at IS NULL`;
    if (!user) throw new ApiError('NOT_FOUND');
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`INSERT INTO credit_accounts (user_id) VALUES (${userId}) ON CONFLICT (user_id) DO NOTHING`,
      );
      const locked = (await tx.execute(
        sql`SELECT balance FROM credit_accounts WHERE user_id = ${userId} FOR UPDATE`,
      )) as unknown as { balance: number }[];
      const before = locked[0]?.balance ?? 0;
      const after = before + body.amount;
      if (after < 0) throw new ApiError('CREDITS_BELOW_ZERO', { balance: before });
      const kind = body.amount > 0 ? 'grant' : 'revoke';
      const inserted = (await tx.execute(sql`
        INSERT INTO credit_ledger (user_id, kind, amount, balance_after, staff_id, reason, idempotency_key)
        VALUES (${userId}, ${kind}, ${body.amount}, ${after}, ${staff.staffId}, ${body.reason}, ${`staff:${key}`})
        ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`)) as unknown as {
        id: string;
      }[];
      // The same request sent twice (one idempotency key) is written once.
      if (!inserted.length) return;
      await tx.execute(
        sql`UPDATE credit_accounts SET balance = ${after} WHERE user_id = ${userId}`,
      );
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: kind === 'grant' ? 'credits.grant' : 'credits.revoke',
        entityType: 'user',
        entityId: userId,
        before: { balance: before },
        after: { balance: after, amount: body.amount, ledger_id: inserted[0]!.id },
      });
      await this.events.write(tx, { staffId: staff.staffId }, 'credits_granted', {
        user_id: userId,
        kind,
        amount: body.amount,
      });
    });
    return this.balance(userId);
  }

  async prices(): Promise<CreditPrice[]> {
    const rows = await this.db.sql<
      {
        capability: AiCapability;
        credits: number;
        provisional: boolean;
        basis: string;
        updated_at: Date | string;
      }[]
    >`
      SELECT capability::text AS capability, credits, provisional, basis, updated_at FROM credit_prices ORDER BY capability`;
    return rows.map((r) => ({ ...r, updated_at: iso(r.updated_at) }));
  }

  /** Super admin only (row 106); C1 reason; audited `credits.price_update`. */
  async setPrice(
    staff: StaffActor,
    capability: AiCapability,
    body: CreditPriceUpdate,
    reason: string,
  ): Promise<CreditPrice> {
    await this.db.db.transaction(async (tx) => {
      const prev = (await tx.execute(
        sql`SELECT credits, provisional FROM credit_prices WHERE capability = ${capability}::ai_capability FOR UPDATE`,
      )) as unknown as { credits: number; provisional: boolean }[];
      await tx.execute(sql`
        INSERT INTO credit_prices (capability, credits, provisional, basis, updated_by, updated_at)
        VALUES (${capability}::ai_capability, ${body.credits}, ${body.provisional}, ${body.basis}, ${staff.staffId}, now())
        ON CONFLICT (capability) DO UPDATE SET credits = EXCLUDED.credits, provisional = EXCLUDED.provisional,
          basis = EXCLUDED.basis, updated_by = EXCLUDED.updated_by, updated_at = now()`);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'credits.price_update',
        entityType: 'credit_price',
        entityId: null,
        before: prev[0] ? { capability, ...prev[0] } : { capability, credits: null },
        after: { capability, credits: body.credits, provisional: body.provisional },
      });
    });
    const all = await this.prices();
    return all.find((p) => p.capability === capability)!;
  }

  /** A staff read of a person's credits: audited `credits.view` with the access reason. */
  async staffView(
    staff: StaffActor,
    userId: string,
    reason: string,
  ): Promise<{ balance: CreditBalance; ledger: CreditLedgerPage }> {
    const [user] = await this.db.sql<{ id: string }[]>`SELECT id FROM users WHERE id = ${userId}`;
    if (!user) throw new ApiError('NOT_FOUND');
    await this.db.db.transaction((tx) =>
      this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'credits.view',
        entityType: 'user',
        entityId: userId,
      }),
    );
    return {
      balance: await this.balance(userId),
      ledger: await this.ledger(userId, undefined, 50, true),
    };
  }
}

function encodeCursor(at: string, id: string): string {
  return Buffer.from(`${at}|${id}`).toString('base64url');
}
function decodeCursor(c: string): [string | null, string | null] {
  const [at, id] = Buffer.from(c, 'base64url').toString().split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/i.test(id))
    throw new ApiError('VALIDATION_FAILED');
  return [at, id];
}
