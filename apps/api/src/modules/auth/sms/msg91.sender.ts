import type { OtpSmsKind, SmsSender } from './sms-sender';

/**
 * MSG91 OTP send (DLT template), ported from Rapidry's client with its fixes: a hard timeout,
 * the number never in a URL, and no response body in logs. The template id is DLT-registered
 * (P0); until then staging uses dev_log only locally and cannot send.
 */
export class Msg91SmsSender implements SmsSender {
  constructor(
    private readonly authKey: string,
    private readonly templateId: string,
    private readonly stepUpTemplateId: string | undefined,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendOtp(
    phoneE164: string,
    code: string,
    kind: OtpSmsKind,
  ): Promise<{ providerRef: string | null }> {
    const templateId = kind === 'step_up' ? this.stepUpTemplateId : this.templateId;
    // No registered NTF-02 template: the send fails and the challenge is marked failed.
    if (!templateId) throw new Error('MSG91 step-up template not configured');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const res = await this.fetchImpl('https://control.msg91.com/api/v5/flow', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          authkey: this.authKey,
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          template_id: templateId,
          short_url: '0',
          recipients: [{ mobiles: phoneE164.replace('+', ''), otp: code }],
        }),
      });
      if (!res.ok) throw new Error(`MSG91 responded ${res.status}`);
      const body = (await res.json().catch(() => ({}))) as {
        request_id?: unknown;
        message?: unknown;
      };
      const ref =
        typeof body.request_id === 'string'
          ? body.request_id
          : typeof body.message === 'string'
            ? body.message
            : null;
      return { providerRef: ref };
    } finally {
      clearTimeout(timer);
    }
  }
}
