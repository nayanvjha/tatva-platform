/**
 * Email senders (Scenario 2 W4.05). The provider sits behind this interface; until the founder
 * chooses one (D-RM-10) only two exist: `FakeEmailSender` (local and test: records in memory, sends
 * nothing anywhere) and `DisabledEmailSender` (staging and production today: never called, every
 * queued row ends `suppressed` with `provider_disabled`). A real adapter is added after D-RM-10, with
 * its credentials from env only.
 *
 * A sender never logs an address, a subject or a body: callers log the delivery id and outcome only.
 */

export interface EmailMessage {
  to: string;
  subject: string;
  /** Plain text (template version 1); no HTML yet. */
  text: string;
  /** The same key never sends twice at a provider that honours it (the fake does). */
  idempotencyKey: string;
}

/**
 * The provider's answer. `retryable` is worth another attempt (timeout, rate limit, outage);
 * `permanent` is not (a bad or bouncing address, a refused message). `code` is a short provider word
 * such as `bounced` or `rate_limited`, never a message text or an address.
 */
export type EmailResult =
  { ok: true; providerRef: string } | { ok: false; kind: 'retryable' | 'permanent'; code: string };

export interface EmailSender {
  readonly name: 'fake' | 'disabled';
  send(message: EmailMessage): Promise<EmailResult>;
}

/** A provider word safe to store in `reason_code` and `provider_status` (0124 check). */
export function safeCode(code: string): string {
  return /^[A-Za-z0-9_.-]{1,60}$/.test(code) ? code : 'provider_error';
}

/**
 * Local and test only (the worker refuses `EMAIL_PROVIDER=fake` elsewhere). Keeps what it was asked
 * to send in memory, for tests to read; nothing is written to a log or a file, since a log would
 * hold the address. `script` lets a test answer each send in turn (retryable, permanent, ok).
 */
export class FakeEmailSender implements EmailSender {
  readonly name = 'fake' as const;
  readonly sent: EmailMessage[] = [];
  private readonly byKey = new Map<string, string>();
  private n = 0;

  constructor(private readonly script: EmailResult[] = []) {}

  send(message: EmailMessage): Promise<EmailResult> {
    const known = this.byKey.get(message.idempotencyKey);
    if (known) return Promise.resolve({ ok: true, providerRef: known });
    const next = this.script.shift();
    if (next && !next.ok) return Promise.resolve(next);
    this.n += 1;
    const ref = next?.ok ? next.providerRef : `fake-email-${this.n}`;
    this.byKey.set(message.idempotencyKey, ref);
    this.sent.push(message);
    return Promise.resolve({ ok: true, providerRef: ref });
  }
}

/** No provider (EMAIL_PROVIDER=disabled): the job suppresses before it would ever call this. */
export class DisabledEmailSender implements EmailSender {
  readonly name = 'disabled' as const;
  send(): Promise<EmailResult> {
    return Promise.reject(new Error('email is disabled'));
  }
}
