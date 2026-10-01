import { Logger } from '@nestjs/common';
import type { OtpSmsKind, SmsSender } from './sms-sender';

/**
 * Local and test only (refused elsewhere by env validation): writes the code to the API log so
 * a developer can sign in without SMS. The code exists only on the server, never in the app.
 */
export class DevLogSmsSender implements SmsSender {
  private readonly logger = new Logger('DevSms');
  readonly sent: { phone: string; code: string; kind: OtpSmsKind }[] = [];

  sendOtp(
    phoneE164: string,
    code: string,
    kind: OtpSmsKind = 'sign_in',
  ): Promise<{ providerRef: string | null }> {
    this.sent.push({ phone: phoneE164, code, kind });
    this.logger.warn({ phone_last2: phoneE164.slice(-2), kind }, `DEV ONLY one-time code: ${code}`);
    return Promise.resolve({ providerRef: null });
  }
}
