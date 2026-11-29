'use client';

import {
  type AiCapability,
  CreditBalance,
  creditPriceLine,
  CreditLedgerPage,
} from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';

/**
 * G-24: the member's credits from `GET /me/credits` (balance, held, available, prices) and the price
 * line on an AI submit. Every figure comes from the API; nothing here is a hard-coded price. With
 * credits switched off (or the member signed out) there is no line at all.
 */
export const readCredits = (fetcher?: typeof fetch) =>
  memberFetch('/me/credits', CreditBalance, {}, fetcher);
export const readLedger = (cursor?: string, fetcher?: typeof fetch) =>
  memberFetch(
    `/me/credits/ledger${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    CreditLedgerPage,
    {},
    fetcher,
  );

export function priceLineFor(b: CreditBalance | null, capability: AiCapability): string | null {
  if (!b?.enabled) return null;
  return creditPriceLine(b.prices[capability] ?? 0, b.available);
}

export function useCreditLine(capability: AiCapability): string | null {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void readCredits().then((r) => {
      if (live) setLine(r.ok ? priceLineFor(r.data, capability) : null);
    });
    return () => {
      live = false;
    };
  }, [capability]);
  return line;
}
