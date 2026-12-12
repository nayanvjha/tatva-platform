import { CreditBalance, CreditLedgerPage, type CreditLedgerEntry } from '@tatva/contracts';
import { z } from 'zod';
import { api } from './api';
import { readCache, writeCache } from './offline-cache';

/**
 * Design parity P2.7 (screens 042-043): the member's Tatva AI credits on the phone. A read over the
 * existing G-24 routes (`GET /me/credits`, `GET /me/credits/ledger`), the same ones the web credits
 * page reads. No new backend: the ledger is already one append-only row per grant, charge and
 * refund. Credits are credits, never rupees (D-EC-0601), and there is no buy or top-up anywhere:
 * payments are not set up (MVP-D-002).
 */

const enc = encodeURIComponent;

export const creditsApi = {
  balance: () => api.request('/me/credits', { schema: CreditBalance, screenId: 'AI-CREDITS' }),
  ledger: (cursor?: string) =>
    api.request(`/me/credits/ledger?limit=30${cursor ? `&cursor=${enc(cursor)}` : ''}`, {
      schema: CreditLedgerPage,
      screenId: 'AI-CREDITS',
    }),
};

export const CREDITS_CACHE = 'ai:credits';

/** What the offline copy holds: the balance and the first page of entries, read together. */
const CreditsSnapshotSchema = z
  .object({ balance: CreditBalance, ledger: CreditLedgerPage })
  .strict();
export type CreditsSnapshot = z.infer<typeof CreditsSnapshotSchema>;

export type CreditsLoad =
  | { kind: 'loading' }
  | { kind: 'ready'; snapshot: CreditsSnapshot; cached: false }
  | { kind: 'ready'; snapshot: CreditsSnapshot; cached: true; savedAt: string }
  | { kind: 'failed' };

/** Reads the balance and the first page; a failed read falls back to the last good copy. */
export async function loadCredits(now = Date.now()): Promise<CreditsLoad> {
  try {
    const [balance, ledger] = await Promise.all([creditsApi.balance(), creditsApi.ledger()]);
    const snapshot = { balance, ledger };
    writeCache(CREDITS_CACHE, snapshot);
    return { kind: 'ready', snapshot, cached: false };
  } catch {
    const copy = await readCache(CREDITS_CACHE, CreditsSnapshotSchema, now);
    if (copy) return { kind: 'ready', snapshot: copy.value, cached: true, savedAt: copy.savedAt };
    return { kind: 'failed' };
  }
}

export type { CreditLedgerEntry };
