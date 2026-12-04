/**
 * Notice SMS senders (Scenario 2 W4.06). Three exist:
 * - `Msg91NoticeSender` sends one DLT template through MSG91's flow API, with the request shape and
 *   fixes of the API's OTP sender (apps/api/src/modules/auth/sms/msg91.sender.ts): a hard 5 s
 *   timeout, the number in the body and never the URL, and no response body in any log. The OTP
 *   sender is not changed or shared (the spec's "do not touch"; a shared helper can follow later).
 * - `FakeNoticeSmsSender` (local and test only): records in memory, sends nothing anywhere.
 * - `DisabledNoticeSmsSender` (the default): never called; queued rows end `suppressed`.
 *
 * A sender never logs a number, a text or a template variable: callers log the delivery id and
 * outcome only. Real sending waits on DLT templates and an auth key (D-RM-10).
 */

export interface NoticeSms {
  /** The account phone in E.164 (+91...), only ever `users.phone`. */
  to: string;
  /** The DLT template id for the code (MSG91_NOTICE_TEMPLATES). */
  templateId: string;
  /** The template variables: the name and the app link, nothing else (D-S2-4603). */
  vars: { name: string; link: string };
  /** The rendered text, for the fake sender and tests only; MSG91 renders its own from the template. */
  text: string;
}

/**
 * The provider's answer. `retryable`: timeout, rate limit, 5xx. `permanent`: a refused number or
 * template, a bad key. `code` is a short word, never a message text or a number.
 */
export type NoticeSmsResult =
  | { ok: true; providerRef: string | null }
  | { ok: false; kind: 'retryable' | 'permanent'; code: string };

export interface NoticeSmsSender {
  readonly name: 'msg91' | 'fake' | 'disabled';
  send(message: NoticeSms): Promise<NoticeSmsResult>;
}

/** The MSG91 flow endpoint the OTP sender uses too. */
export const MSG91_FLOW_URL = 'https://control.msg91.com/api/v5/flow';
export const MSG91_TIMEOUT_MS = 5_000;

const REF = /^[A-Za-z0-9_.:-]{6,100}$/;

/**
 * MSG91 flow send for notices. Assumptions (D-S2-4607, unverified until D-RM-10): the body is
 * `{ template_id, short_url: '0', recipients: [{ mobiles, name, link }] }` with the variables named as
 * in the registered template; a 2xx answer with `type: 'error'` is a refusal, not a send; the request
 * id comes back in `request_id` or, for `type: 'success'`, in `message`. One recipient per request,
 * so one request id per row. A 401 or 403 (bad key) and a 4xx refusal are permanent; 408, 429 and
 * 5xx, a timeout or a network error are retryable.
 */
export class Msg91NoticeSender implements NoticeSmsSender {
  readonly name = 'msg91' as const;

  constructor(
    private readonly authKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly timeoutMs = MSG91_TIMEOUT_MS,
  ) {}

  async send(message: NoticeSms): Promise<NoticeSmsResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      let res: Response;
      try {
        res = await this.fetchImpl(MSG91_FLOW_URL, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            authkey: this.authKey,
            'content-type': 'application/json',
            accept: 'application/json',
          },
          body: JSON.stringify({
            template_id: message.templateId,
            short_url: '0',
            recipients: [
              {
                mobiles: message.to.replace('+', ''),
                name: message.vars.name,
                link: message.vars.link,
              },
            ],
          }),
        });
      } catch (err) {
        const aborted = (err as { name?: string }).name === 'AbortError';
        return { ok: false, kind: 'retryable', code: aborted ? 'timeout' : 'network_error' };
      }
      if (res.status === 408 || res.status === 429 || res.status >= 500) {
        return { ok: false, kind: 'retryable', code: `http_${res.status}` };
      }
      if (!res.ok) return { ok: false, kind: 'permanent', code: `http_${res.status}` };
      const body = (await res.json().catch(() => ({}))) as {
        type?: unknown;
        request_id?: unknown;
        message?: unknown;
      };
      if (body.type === 'error') return { ok: false, kind: 'permanent', code: 'provider_refused' };
      const ref =
        typeof body.request_id === 'string'
          ? body.request_id
          : body.type === 'success' && typeof body.message === 'string'
            ? body.message
            : null;
      return { ok: true, providerRef: ref && REF.test(ref) ? ref : null };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Local and test only (the worker refuses `SMS_NOTICE_PROVIDER=fake` elsewhere). Keeps what it was
 * asked to send in memory for tests; nothing goes to a log or a file. `script` answers each send in
 * turn (retryable, permanent, ok), so a test can make it time out twice and then succeed (AC-04).
 */
export class FakeNoticeSmsSender implements NoticeSmsSender {
  readonly name = 'fake' as const;
  readonly sent: NoticeSms[] = [];
  private n = 0;

  constructor(private readonly script: NoticeSmsResult[] = []) {}

  send(message: NoticeSms): Promise<NoticeSmsResult> {
    const next = this.script.shift();
    if (next && !next.ok) return Promise.resolve(next);
    this.n += 1;
    this.sent.push(message);
    return Promise.resolve({
      ok: true,
      providerRef: next?.ok && next.providerRef ? next.providerRef : `fake-sms-${this.n}-ref`,
    });
  }
}

/** No provider (SMS_NOTICE_PROVIDER=disabled): the job suppresses before it would ever call this. */
export class DisabledNoticeSmsSender implements NoticeSmsSender {
  readonly name = 'disabled' as const;
  send(): Promise<NoticeSmsResult> {
    return Promise.reject(new Error('sms notices are disabled'));
  }
}
