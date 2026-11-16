'use client';

import { createContext, useContext } from 'react';

/**
 * DS-008 (BF-081): `WEB_MEMBER_SIGNIN=on`, read on the server, so the browser cannot turn account
 * saving on by itself. Off (unset), the studio is exactly the device-only studio: no sign-in, no
 * offer, no account words. On, the API still decides (`GET /auth/web/status`).
 */
export interface AccountFlagValue {
  enabled: boolean;
  /** DS-010 item 14: `?plan=<account plan id>` from the home projects page. */
  openAccountPlanId: string | null;
}

export const AccountFlag = createContext<AccountFlagValue>({
  enabled: false,
  openAccountPlanId: null,
});

export const useAccountFlag = () => useContext(AccountFlag);
