import { track } from './analytics';
import { screenForPath } from './screen-ids';

/**
 * Sign-in events from A-03 and A-04 (13 §2.3.1; P15 7.9). The phone and the code are never props;
 * the counters live in memory for this app session only.
 */
let started = false;
let requests = 0;

/** `signup_started`: the first valid "Send code" in this app session, before the API answers. */
export function trackSignupStarted(returnTo: string | null): void {
  if (started) return;
  started = true;
  track('signup_started', { source_screen_id: screenForPath(returnTo) }, 'A-03');
}

/** `otp_requested`: `POST /auth/otp/request` answered 202. */
export function trackOtpRequested(isResend: boolean, screenId: 'A-03' | 'A-04'): void {
  requests += 1;
  track('otp_requested', { is_resend: isResend, attempt_number: requests }, screenId);
}

/** `otp_failed`: verify refused the code (401 or 423). */
export function trackOtpFailed(
  code: 'OTP_INVALID' | 'OTP_EXPIRED' | 'OTP_LOCKED',
  attemptsLeft: number | null,
): void {
  track('otp_failed', { error_code: code, attempts_left: attemptsLeft }, 'A-04');
}

/** Tests only. */
export function resetAuthEvents(): void {
  started = false;
  requests = 0;
}
