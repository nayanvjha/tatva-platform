import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { SmsTarget } from '@tatva/contracts';
import { parseSmsTemplates, smsChannelSettings, smsCodesNow } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';

/** The most report entries one webhook call may carry; the rest are ignored (rate safety). */
export const SMS_REPORT_MAX_ENTRIES = 200;

export type SmsReportOutcome = 'delivered' | 'failed' | 'other';

export interface SmsReportEntry {
  /** MSG91's request id: what the worker stored in `provider_ref` when the send was taken. */
  ref: string;
  outcome: SmsReportOutcome;
  /** A short word safe for `provider_status` (0124 check): never a number or message text. */
  word: string;
}

const REF = /^[A-Za-z0-9_.:-]{6,100}$/;
/** MSG91 numeric DLR codes (assumed from MSG91's report codes; unverified until D-RM-10, D-S2-4607). */
const DELIVERED_CODES = new Set(['1']);
const FAILED_CODES = new Set(['2', '9', '16', '17', '25', '26']);
const CODE_WORDS: Record<string, string> = {
  '1': 'DELIVERED',
  '2': 'FAILED',
  '8': 'SUBMITTED',
  '9': 'NDNC',
  '16': 'REJECTED',
  '17': 'BLOCKED',
  '25': 'REJECTED',
  '26': 'REJECTED',
};

const str = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : null;

/** A provider word folded to the stored shape, or null when nothing safe is left. */
function safeWord(raw: string | null): string | null {
  if (!raw) return null;
  const w = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  // A digit run of 6 or more could be part of a phone number: never stored.
  if (!w || /\d{6,}/.test(w)) return null;
  return w;
}

const DELIVERED_WORDS = new Set(['DELIVERED', 'DELIVRD']);
const FAILED_WORDS = new Set([
  'FAILED',
  'UNDELIVERED',
  'UNDELIV',
  'REJECTED',
  'REJECTD',
  'NDNC',
  'BLOCKED',
  'EXPIRED',
  'INVALID_NUMBER',
]);

/**
 * A recognised numeric code decides alone; otherwise only an exact status word counts. Anything
 * else (for example "Submitted for delivery") is `other`, since delivered and failed are final.
 */
function outcomeOf(status: string | null, desc: string | null): SmsReportOutcome {
  if (status && DELIVERED_CODES.has(status)) return 'delivered';
  if (status && FAILED_CODES.has(status)) return 'failed';
  if (status && /^\d+$/.test(status)) return 'other';
  for (const raw of [status, desc]) {
    const w = safeWord(raw);
    if (w && DELIVERED_WORDS.has(w)) return 'delivered';
    if (w && FAILED_WORDS.has(w)) return 'failed';
  }
  return 'other';
}

/**
 * Reads an MSG91 delivery report into entries, tolerantly, since the payload shape is an assumption
 * until a real report is seen under D-RM-10 (D-S2-4607). Accepted: `{ data: [...] }`, a top-level
 * array, or one object; each item names its request id as `requestId`, `request_id` or `requestID`,
 * and carries either a `report` array of `{ status, desc }` (MSG91's classic DLR push) or its own
 * `status` and `desc`. The number in a report is never read. Anything else is skipped.
 */
export function parseSmsReport(body: unknown): SmsReportEntry[] {
  const root =
    body && typeof body === 'object' && !Array.isArray(body) && 'data' in body ? body.data : body;
  const items: unknown[] = Array.isArray(root) ? root : root ? [root] : [];
  const out: SmsReportEntry[] = [];
  for (const item of items.slice(0, SMS_REPORT_MAX_ENTRIES)) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const ref = str(o.requestId) ?? str(o.request_id) ?? str(o.requestID);
    if (!ref || !REF.test(ref)) continue;
    const reports = Array.isArray(o.report) ? o.report : [o];
    for (const r of reports.slice(0, SMS_REPORT_MAX_ENTRIES)) {
      if (!r || typeof r !== 'object') continue;
      const rr = r as Record<string, unknown>;
      const status = str(rr.status);
      const desc = str(rr.desc) ?? str(rr.description);
      const outcome = outcomeOf(status, desc);
      const word =
        safeWord(desc) ??
        (status && CODE_WORDS[status] ? CODE_WORDS[status] : safeWord(status)) ??
        (outcome === 'other' ? 'UNKNOWN' : outcome.toUpperCase());
      out.push({ ref, outcome, word });
      if (out.length >= SMS_REPORT_MAX_ENTRIES) return out;
    }
  }
  return out;
}

const digest = (v: string) => createHash('sha256').update(v).digest();

/**
 * SMS notices on the API side (Scenario 2 W4.06): whether they are on, which codes can produce an SMS
 * row now, the account phone's last four digits for A-19, and the MSG91 delivery report. The phone
 * number is only ever read for its last four digits, and only for its owner; the report body is never
 * logged or stored, only a short status word on the matching row.
 */
@Injectable()
export class NoticeSmsService {
  /** D-S2-4601: the same SMS_NOTICE_PROVIDER as the worker; `disabled` hides SMS everywhere. */
  readonly on: boolean;
  private readonly templates: Readonly<Record<string, string>>;
  private readonly secret: Buffer | null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
  ) {
    this.on = env.SMS_NOTICE_PROVIDER !== 'disabled';
    const parsed = parseSmsTemplates(env.MSG91_NOTICE_TEMPLATES);
    this.templates = parsed.ok ? parsed.templates : {};
    this.secret = env.MSG91_SMS_WEBHOOK_SECRET ? digest(env.MSG91_SMS_WEBHOOK_SECRET) : null;
  }

  /** The codes that can produce an SMS row now (SMS_CODES, staff narrowing, a template id). */
  async codesNow(): Promise<Set<string>> {
    if (!this.on) return new Set();
    const [row] = (await this.db.db.execute(sql`
      SELECT value FROM settings WHERE key = 'notifications.channels'`)) as unknown as {
      value: unknown;
    }[];
    return smsCodesNow(smsChannelSettings(row?.value ?? null), this.templates);
  }

  /** The account phone as its last four digits, or null without one. */
  async target(userId: string): Promise<SmsTarget | null> {
    const [row] = (await this.db.db.execute(sql`
      SELECT right(phone, 4) AS last4 FROM users WHERE id = ${userId} AND phone IS NOT NULL`)) as unknown as {
      last4: string;
    }[];
    return row && /^\d{4}$/.test(row.last4) ? { phone_last4: row.last4 } : null;
  }

  /**
   * The shared secret, compared in constant time (both sides hashed first, so lengths never leak).
   * No secret configured (or SMS notices off) refuses every call.
   */
  secretMatches(given: string | undefined): boolean {
    if (!this.on || !this.secret || !given) return false;
    return timingSafeEqual(digest(given), this.secret);
  }

  /**
   * Applies a delivery report: per entry, only the SMS row with that `provider_ref` that is `sent`.
   * Delivered sets `delivered_at` once (a repeat keeps the first time) and the status word; failed
   * ends a row not yet delivered `failed` with `dlr_failed`; anything else only records the word on
   * a row not yet delivered. Unknown refs change nothing. Returns how many rows changed.
   */
  async applyReport(entries: SmsReportEntry[]): Promise<number> {
    let changed = 0;
    for (const e of entries) {
      let query;
      if (e.outcome === 'delivered') {
        query = sql`
          UPDATE notification_deliveries
             SET delivered_at = coalesce(delivered_at, now()), provider_status = ${e.word}
           WHERE channel = 'sms' AND provider_ref = ${e.ref} AND status = 'sent'
             AND (delivered_at IS NULL OR provider_status IS DISTINCT FROM ${e.word})
          RETURNING id`;
      } else if (e.outcome === 'failed') {
        query = sql`
          UPDATE notification_deliveries
             SET status = 'failed', reason_code = 'dlr_failed', provider_status = ${e.word}
           WHERE channel = 'sms' AND provider_ref = ${e.ref} AND status = 'sent'
             AND delivered_at IS NULL
          RETURNING id`;
      } else {
        query = sql`
          UPDATE notification_deliveries SET provider_status = ${e.word}
           WHERE channel = 'sms' AND provider_ref = ${e.ref} AND status = 'sent'
             AND delivered_at IS NULL AND provider_status IS DISTINCT FROM ${e.word}
          RETURNING id`;
      }
      const rows = (await this.db.db.execute(query)) as unknown as { id: string }[];
      changed += rows.length;
    }
    return changed;
  }
}
