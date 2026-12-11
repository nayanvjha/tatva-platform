import { DrawingIssueList, PlanExport } from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';
import {
  SHEETS_POLL_MS,
  sheetsStageText,
  type SheetsAccount,
  type SheetsClient,
} from '../DrawingSheetsCard';

/**
 * BF-160 item 7 (D-BF-1602, REVIEW): the server drawing sheets for a signed-in member, through the
 * DS-063 routes as they are (owner only, `features.plan_studio` and `features.plan_sheets`).
 * `memberSheetsClient` is the plans API client `DrawingSheetsCard` was waiting for; `packSheets`
 * asks for A4 sheets of the last saved version with every schedule, waits with the card's own
 * stage words, fetches the file from its short-lived link and then deletes it from Tatva. Any
 * failure (switch off, render failed, removed, link not readable) gives null: the pack is still
 * made, without the sheets, and says so.
 */

/** The most polls before the pack gives up on the sheets (3 minutes at 2 s; an estimate). */
export const PACK_SHEETS_MAX_POLLS = 90;

export function memberSheetsClient(fetcher?: typeof fetch): SheetsClient {
  return {
    async create(planId, body) {
      const r = await memberFetch(
        `/plans/${planId}/exports/sheets`,
        PlanExport,
        { method: 'POST', body },
        fetcher,
      );
      if (r.ok) return r.data;
      if (r.status === 404) return 'off';
      throw new Error(r.code);
    },
    async get(planId, exportId) {
      const r = await memberFetch(`/plans/${planId}/exports/${exportId}`, PlanExport, {}, fetcher);
      if (r.ok) return r.data;
      if (r.status === 404) return 'gone';
      throw new Error(r.code);
    },
    async remove(planId, exportId) {
      await memberFetch(
        `/plans/${planId}/exports/${exportId}`,
        null,
        { method: 'DELETE' },
        fetcher,
      );
    },
    async createSet(planId, body) {
      const r = await memberFetch(
        `/plans/${planId}/exports/a3-set`,
        PlanExport,
        { method: 'POST', body },
        fetcher,
      );
      if (r.ok) return r.data;
      if (r.status === 404) return 'off';
      if (r.status === 403) return 'forbidden';
      throw new Error(r.code);
    },
    async createPart(planId, body) {
      const r = await memberFetch(
        `/plans/${planId}/exports/part`,
        PlanExport,
        { method: 'POST', body },
        fetcher,
      );
      if (r.ok) return r.data;
      if (r.status === 404) return 'off';
      if (r.status === 403) return 'forbidden';
      if (r.code === 'GEOMETRY_FAILED') return 'failed';
      if (r.code === 'INVALID_STATE') return 'no_step';
      if (r.code === 'EXPORT_NOT_READY')
        return r.details?.reason === 'another_export_running' ? 'busy' : 'not_ready';
      throw new Error(r.code);
    },
    async issues(planId) {
      const r = await memberFetch(`/plans/${planId}/issues`, DrawingIssueList, {}, fetcher);
      return r.ok ? r.data.items : [];
    },
  };
}

export interface PackSheetsOptions {
  /** The card's stage words ("Drawing sheet 2 of 4"). */
  onStage?: (text: string) => void;
  /** Reads the ready file's link (the browser's `fetch` by default). */
  download?: (url: string) => Promise<Uint8Array>;
  wait?: (ms: number) => Promise<void>;
  pollMs?: number;
  maxPolls?: number;
}

const ALL = { doors: true, windows: true, furniture: true, materials: true };

async function readLink(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(String(res.status));
  return new Uint8Array(await res.arrayBuffer());
}

export async function packSheets(
  account: SheetsAccount,
  opts: PackSheetsOptions = {},
): Promise<Uint8Array | null> {
  const { client, planId } = account;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const say = opts.onStage ?? (() => undefined);
  let exp: PlanExport | 'off' | 'gone';
  try {
    exp = await client.create(planId, {
      version: account.savedVersion,
      paper: 'A4',
      schedules: ALL,
    });
  } catch {
    return null;
  }
  if (exp === 'off') return null;
  const id = exp.id;
  try {
    for (let i = 0; exp !== 'gone' && exp.status !== 'ready'; i++) {
      if (exp.status === 'failed' || exp.status === 'cancelled') return null;
      if (i >= (opts.maxPolls ?? PACK_SHEETS_MAX_POLLS)) return null;
      say(sheetsStageText(exp));
      await wait(opts.pollMs ?? SHEETS_POLL_MS);
      exp = await client.get(planId, id);
    }
    if (exp === 'gone' || !exp.url) return null;
    say(sheetsStageText(exp));
    return await (opts.download ?? readLink)(exp.url);
  } catch {
    return null;
  } finally {
    // The file is removed from Tatva once the pack has it (or gave up on it), as after delivery.
    void client.remove(planId, id).catch(() => undefined);
  }
}
