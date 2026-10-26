/**
 * Push providers (P11.2-3, D-P11-01). Expo's push service is the one transport: it hands Android
 * messages to FCM and iPhone messages to APNs with the credentials stored in the Expo project, so
 * this code holds no Google or Apple key. Direct FCM and APNs come only on the MVP-D-115 trigger.
 *
 * A provider never logs a token, title or body: callers log the delivery id and outcome only.
 */

/** One Expo push message (Expo push API v2). Fields not listed here are never sent. */
export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: { v: 1; n: string; code: string; link: string | null };
  sound: 'default';
  ttl: number;
  priority: 'normal' | 'high';
  /** Android only (D-P11-23). */
  channelId?: 'messages' | 'account' | 'general';
  /** iPhone only. */
  interruptionLevel?: 'active' | 'time-sensitive';
}

/** A ticket per message, in order. `error` is the provider's code, e.g. DeviceNotRegistered. */
export type PushTicket = { ok: true; id: string } | { ok: false; error: string };
export type PushReceipt = { ok: true } | { ok: false; error: string };

export interface PushProvider {
  readonly name: 'expo' | 'fake' | 'disabled';
  /** Sends up to 100 messages; throws on a network or server failure (the job retries). */
  send(messages: PushMessage[]): Promise<PushTicket[]>;
  /** Reads receipts for tickets; ids missing from the answer are not ready yet. */
  receipts(ids: string[]): Promise<Record<string, PushReceipt>>;
}

/** Errors worth another attempt (P11.2-4); everything else ends the row `failed`. */
export const RETRYABLE = new Set(['MessageRateExceeded', 'ProviderUnavailable']);

export class ProviderUnavailable extends Error {
  constructor(status: number) {
    super(`push provider answered ${status}`);
    this.name = 'ProviderUnavailable';
  }
}

const EXPO_SEND = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts';

type ExpoTicket = { status: 'ok'; id: string } | { status: 'error'; details?: { error?: string } };
type ExpoReceipt = { status: 'ok' } | { status: 'error'; details?: { error?: string } };

export class ExpoPushProvider implements PushProvider {
  readonly name = 'expo' as const;

  constructor(
    private readonly accessToken?: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async post(url: string, body: unknown): Promise<unknown> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'accept-encoding': 'gzip, deflate',
      'content-type': 'application/json',
    };
    if (this.accessToken) headers.authorization = `Bearer ${this.accessToken}`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 429 || res.status >= 500) throw new ProviderUnavailable(res.status);
    if (!res.ok) throw new Error(`push provider refused the request: ${res.status}`);
    return res.json();
  }

  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    if (messages.length > 100) throw new Error('at most 100 messages per request');
    const json = (await this.post(EXPO_SEND, messages)) as { data?: ExpoTicket[] };
    const data = json.data ?? [];
    return messages.map((_, i): PushTicket => {
      const t = data[i];
      if (!t) return { ok: false, error: 'MissingTicket' };
      return t.status === 'ok'
        ? { ok: true, id: t.id }
        : { ok: false, error: t.details?.error ?? 'UnknownError' };
    });
  }

  async receipts(ids: string[]): Promise<Record<string, PushReceipt>> {
    const out: Record<string, PushReceipt> = {};
    for (let i = 0; i < ids.length; i += 1000) {
      const json = (await this.post(EXPO_RECEIPTS, { ids: ids.slice(i, i + 1000) })) as {
        data?: Record<string, ExpoReceipt>;
      };
      for (const [id, r] of Object.entries(json.data ?? {})) {
        out[id] =
          r.status === 'ok'
            ? { ok: true }
            : { ok: false, error: r.details?.error ?? 'UnknownError' };
      }
    }
    return out;
  }
}

/**
 * Records messages in memory (local and test only, refused elsewhere by env.ts). A token ending in
 * `-dead]` answers DeviceNotRegistered and one ending in `-busy]` MessageRateExceeded, so tests can
 * walk every outcome without a phone.
 */
export class FakePushProvider implements PushProvider {
  readonly name = 'fake' as const;
  readonly sent: PushMessage[] = [];
  /** Receipt answers by ticket id; anything else is ok. */
  readonly receiptErrors = new Map<string, string>();
  failNext = 0;
  private seq = 0;

  send(messages: PushMessage[]): Promise<PushTicket[]> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      return Promise.reject(new ProviderUnavailable(503));
    }
    const tickets = messages.map((m): PushTicket => {
      if (m.to.endsWith('-dead]')) return { ok: false, error: 'DeviceNotRegistered' };
      if (m.to.endsWith('-busy]')) return { ok: false, error: 'MessageRateExceeded' };
      this.sent.push(m);
      this.seq += 1;
      return { ok: true, id: `fake-ticket-${this.seq}` };
    });
    return Promise.resolve(tickets);
  }

  receipts(ids: string[]): Promise<Record<string, PushReceipt>> {
    return Promise.resolve(
      Object.fromEntries(
        ids.map((id): [string, PushReceipt] => {
          const error = this.receiptErrors.get(id);
          return [id, error ? { ok: false, error } : { ok: true }];
        }),
      ),
    );
  }
}

/** Sends nothing: rows end `suppressed` with `provider_disabled`. */
export class DisabledPushProvider implements PushProvider {
  readonly name = 'disabled' as const;
  send(): Promise<PushTicket[]> {
    return Promise.reject(new Error('push provider is disabled'));
  }
  receipts(): Promise<Record<string, PushReceipt>> {
    return Promise.resolve({});
  }
}
