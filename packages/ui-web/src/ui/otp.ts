/** Pure rules for the six-digit code field (kit 40.6), kept apart so they can be unit tested. */
export const OTP_LENGTH = 6;

/** Digits only, at most six: pasting "482 913" or "Code: 482913" fills every cell. */
export function sanitizeOtp(input: string): string {
  return input.replace(/\D/g, '').slice(0, OTP_LENGTH);
}

/** The sixth digit submits, once per code: only when the value has just become complete. */
export function completesOtp(previous: string, next: string): boolean {
  return next.length === OTP_LENGTH && previous !== next;
}

/** The cell that shows the caret: the next empty one, or the last when full. */
export function currentOtpCell(value: string): number {
  return Math.min(value.length, OTP_LENGTH - 1);
}
