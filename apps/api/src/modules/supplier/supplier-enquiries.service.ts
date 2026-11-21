import { Inject, Injectable } from '@nestjs/common';
import type {
  AskSupplier,
  ReplySupplierEnquiry,
  SupplierEnquiryList,
  SupplierEnquirySummary,
  SupplierEnquiryThread,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { memberVisible, takesEnquiriesSql } from '../catalogue/catalogue-rules';
import { SupplierAccessService, type SupplierContext } from './supplier-access.service';

type Instant = string | Date;
const iso = (v: Instant) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');

type Side = 'member' | 'supplier';

interface SummaryRow {
  id: string;
  status: SupplierEnquirySummary['status'];
  product_id: string | null;
  product_name: string;
  other_party: string;
  last_message_at: Instant;
  unread: boolean;
  created_at: Instant;
}

/**
 * EC-017 "Ask the supplier" (EC-P-06, EC-SU-06; D-EC-1707). A member asks about a listed product
 * whose supplier is active and has someone to answer; the question goes with the consent they gave
 * to share their first name and the question (never their phone number). The supplier answers on
 * the web. One open enquiry per member, supplier and product: asking again adds to it. Messages are
 * idempotent by `client_msg_id`. No price, review or rating is part of an enquiry (D-EC-0601,
 * D-EC-10). These are their own records, not the professional conversations, which belong to one
 * professional (D-EC-1707).
 */
@Injectable()
export class SupplierEnquiriesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly access: SupplierAccessService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  // Shared reads ---------------------------------------------------------------------------------

  private summarySelect(side: Side, where: SQL): SQL {
    const other =
      side === 'supplier'
        ? sql`coalesce(nullif(split_part(u.name, ' ', 1), ''), 'A Tatva member')`
        : sql`su.name`;
    const lastRead =
      side === 'supplier' ? sql`e.supplier_last_read_at` : sql`e.member_last_read_at`;
    const from = side === 'supplier' ? 'member' : 'supplier';
    return sql`
      SELECT e.id, e.status, e.product_id, e.product_name_snapshot AS product_name,
             ${other} AS other_party, e.last_message_at, e.created_at,
             EXISTS (SELECT 1 FROM catalogue_supplier_enquiry_messages um
                      WHERE um.enquiry_id = e.id AND um.sender = ${from}
                        AND (${lastRead} IS NULL OR um.created_at > ${lastRead})) AS unread
        FROM catalogue_supplier_enquiries e
        JOIN catalogue_suppliers su ON su.id = e.supplier_id
        JOIN users u ON u.id = e.user_id
       WHERE ${where}`;
  }

  private summaryOut(r: SummaryRow): SupplierEnquirySummary {
    return {
      id: r.id,
      status: r.status,
      product_id: r.product_id,
      product_name: r.product_name,
      other_party: r.other_party,
      last_message_at: iso(r.last_message_at),
      unread: r.unread,
      created_at: iso(r.created_at),
    };
  }

  private async list(side: Side, where: SQL): Promise<SupplierEnquiryList> {
    const rows = (await this.db.execute(
      sql`${this.summarySelect(side, where)} ORDER BY e.last_message_at DESC, e.id DESC LIMIT 200`,
    )) as unknown as SummaryRow[];
    return { data: rows.map((r) => this.summaryOut(r)) };
  }

  private async thread(side: Side, where: SQL, id: string): Promise<SupplierEnquiryThread> {
    const [row] = (await this.db.execute(
      this.summarySelect(side, sql`e.id = ${id} AND ${where}`),
    )) as unknown as SummaryRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    const messages = (await this.db.execute(sql`
      SELECT id, sender AS "from", body, created_at
        FROM catalogue_supplier_enquiry_messages
       WHERE enquiry_id = ${id} ORDER BY created_at, id LIMIT 500`)) as unknown as {
      id: string;
      from: Side;
      body: string;
      created_at: Instant;
    }[];
    await this.db.execute(
      side === 'supplier'
        ? sql`UPDATE catalogue_supplier_enquiries SET supplier_last_read_at = now() WHERE id = ${id}`
        : sql`UPDATE catalogue_supplier_enquiries SET member_last_read_at = now() WHERE id = ${id}`,
    );
    return {
      enquiry: this.summaryOut({ ...row, unread: false }),
      messages: messages.map((m) => ({ ...m, created_at: iso(m.created_at) })),
      can_reply: row.status !== 'closed',
    };
  }

  private async addMessage(
    tx: Tx,
    enquiryId: string,
    side: Side,
    userId: string,
    body: ReplySupplierEnquiry,
  ): Promise<void> {
    const inserted = (await tx.execute(sql`
      INSERT INTO catalogue_supplier_enquiry_messages (enquiry_id, sender, sender_user_id, body, client_msg_id)
      VALUES (${enquiryId}, ${side}, ${userId}, ${body.body}, ${body.client_msg_id})
      ON CONFLICT (enquiry_id, client_msg_id) DO NOTHING
      RETURNING id`)) as unknown as { id: string }[];
    if (inserted.length === 0) return; // the same message sent twice
    await tx.execute(sql`
      UPDATE catalogue_supplier_enquiries
         SET last_message_at = now(),
             status = ${side === 'supplier' ? 'answered' : 'open'},
             ${side === 'supplier' ? sql`supplier_last_read_at = now()` : sql`member_last_read_at = now()`}
       WHERE id = ${enquiryId}`);
  }

  // The member's side ----------------------------------------------------------------------------

  async ask(
    actor: UserActor,
    productId: string,
    body: AskSupplier,
  ): Promise<SupplierEnquiryThread> {
    await this.access.assertOn();
    const [p] = (await this.db.execute(sql`
      SELECT p.id, p.name, p.supplier_id, ${takesEnquiriesSql('su')} AS takes
        FROM catalogue_products p
        JOIN catalogue_makers m ON m.id = p.maker_id
        LEFT JOIN catalogue_suppliers su ON su.id = p.supplier_id
       WHERE p.id = ${productId} AND p.status = 'active' AND m.status = 'active'
         AND ${memberVisible('p')}`)) as unknown as {
      id: string;
      name: string;
      supplier_id: string | null;
      takes: boolean | null;
    }[];
    if (!p) throw new ApiError('NOT_FOUND');
    if (!p.supplier_id || !p.takes) throw new ApiError('SUPPLIER_NOT_ENQUIRABLE');
    const id = await this.db.transaction(async (tx) => {
      const [e] = (await tx.execute(sql`
        INSERT INTO catalogue_supplier_enquiries (supplier_id, product_id, product_name_snapshot,
                                                  user_id, consent_at, consent_version)
        VALUES (${p.supplier_id}, ${p.id}, ${p.name.slice(0, 200)}, ${actor.userId}, now(),
                ${body.consent_version})
        ON CONFLICT (user_id, supplier_id, product_id) WHERE status <> 'closed'
        DO UPDATE SET consent_at = now(), consent_version = EXCLUDED.consent_version
        RETURNING id`)) as unknown as { id: string }[];
      await this.addMessage(tx, e!.id, 'member', actor.userId, body);
      return e!.id;
    });
    return this.memberThread(actor, id);
  }

  async memberList(actor: UserActor): Promise<SupplierEnquiryList> {
    await this.access.assertOn();
    return this.list('member', sql`e.user_id = ${actor.userId}`);
  }

  async memberThread(actor: UserActor, id: string): Promise<SupplierEnquiryThread> {
    await this.access.assertOn();
    return this.thread('member', sql`e.user_id = ${actor.userId}`, id);
  }

  async memberReply(
    actor: UserActor,
    id: string,
    body: ReplySupplierEnquiry,
  ): Promise<SupplierEnquiryThread> {
    await this.access.assertOn();
    await this.reply('member', sql`e.user_id = ${actor.userId}`, id, actor.userId, body);
    return this.memberThread(actor, id);
  }

  // The supplier's side --------------------------------------------------------------------------

  async supplierList(ctx: SupplierContext): Promise<SupplierEnquiryList> {
    return this.list('supplier', sql`e.supplier_id = ${ctx.supplierId}`);
  }

  async supplierThread(ctx: SupplierContext, id: string): Promise<SupplierEnquiryThread> {
    return this.thread('supplier', sql`e.supplier_id = ${ctx.supplierId}`, id);
  }

  async supplierReply(
    ctx: SupplierContext,
    id: string,
    body: ReplySupplierEnquiry,
  ): Promise<SupplierEnquiryThread> {
    await this.reply('supplier', sql`e.supplier_id = ${ctx.supplierId}`, id, ctx.userId, body);
    return this.supplierThread(ctx, id);
  }

  /** The supplier closes an enquiry it has finished with; the member can ask again later. */
  async supplierClose(ctx: SupplierContext, id: string): Promise<SupplierEnquiryThread> {
    await this.db.transaction(async (tx) => {
      const [e] = (await tx.execute(sql`
        SELECT e.id, e.status FROM catalogue_supplier_enquiries e
         WHERE e.id = ${id} AND e.supplier_id = ${ctx.supplierId} FOR UPDATE`)) as unknown as {
        id: string;
        status: string;
      }[];
      if (!e) throw new ApiError('NOT_FOUND');
      if (e.status === 'closed') return;
      await tx.execute(sql`
        UPDATE catalogue_supplier_enquiries SET status = 'closed', closed_at = now() WHERE id = ${id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: ctx.userId },
        action: 'supplier.enquiry_close',
        entityType: 'catalogue_supplier_enquiry',
        entityId: id,
        before: { status: e.status },
        after: { status: 'closed' },
      });
    });
    return this.supplierThread(ctx, id);
  }

  private async reply(
    side: Side,
    where: SQL,
    id: string,
    userId: string,
    body: ReplySupplierEnquiry,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [e] = (await tx.execute(sql`
        SELECT e.id, e.status FROM catalogue_supplier_enquiries e
         WHERE e.id = ${id} AND ${where} FOR UPDATE`)) as unknown as {
        id: string;
        status: string;
      }[];
      if (!e) throw new ApiError('NOT_FOUND');
      if (e.status === 'closed') throw new ApiError('SUPPLIER_ENQUIRY_CLOSED');
      await this.addMessage(tx, id, side, userId, body);
    });
  }

  /** Counts for the supplier home. */
  async supplierCounts(ctx: SupplierContext): Promise<{ waiting: number; total: number }> {
    const [c] = (await this.db.execute(sql`
      SELECT count(*) FILTER (WHERE status = 'open')::int AS waiting, count(*)::int AS total
        FROM catalogue_supplier_enquiries WHERE supplier_id = ${ctx.supplierId}`)) as unknown as {
      waiting: number;
      total: number;
    }[];
    return c ?? { waiting: 0, total: 0 };
  }
}
