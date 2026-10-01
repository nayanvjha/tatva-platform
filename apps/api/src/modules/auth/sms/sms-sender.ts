/** Sends the one-time code SMS (NTF-01). Implementations never log the code outside local/test. */
export interface SmsSender {
  sendOtp(phoneE164: string, code: string): Promise<{ providerRef: string | null }>;
}

export const SMS_SENDER = Symbol('SMS_SENDER');
