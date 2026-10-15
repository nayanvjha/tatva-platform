import type { SmsSender } from './sms-sender';

/**
 * Staging before the DLT templates exist (D-RW-08): no SMS provider is configured, so every send
 * fails. The OTP service records `sms_status = failed` and answers as usual, so member sign-in
 * on staging is impossible until MSG91 is set, while the console and everything else run.
 */
export class DisabledSmsSender implements SmsSender {
  sendOtp(): Promise<{ providerRef: string | null }> {
    return Promise.reject(new Error('SMS is disabled in this environment (no DLT templates yet)'));
  }
}
