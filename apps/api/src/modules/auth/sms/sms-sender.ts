export type OtpSmsKind = 'sign_in' | 'step_up';

/**
 * Sends a one-time code SMS: NTF-01 for sign-in, NTF-02 for a step-up action (each its own DLT
 * template). Implementations never log the code outside local/test.
 */
export interface SmsSender {
  sendOtp(
    phoneE164: string,
    code: string,
    kind: OtpSmsKind,
  ): Promise<{ providerRef: string | null }>;
}

export const SMS_SENDER = Symbol('SMS_SENDER');
