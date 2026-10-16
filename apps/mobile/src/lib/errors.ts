import { ApiError, NetworkError } from './api';

/** User-facing copy per error code (06 §12.37: what happened, what to do; never "something went wrong"). */
export function messageFor(err: unknown): string {
  if (err instanceof NetworkError) {
    return err.timedOut
      ? 'Tatva took too long to answer. Try again.'
      : 'You are offline. Check your connection and try again.';
  }
  if (!(err instanceof ApiError)) return 'We could not complete this. Try again.';
  const d = err.details;
  const seconds = typeof d.retry_after_s === 'number' ? d.retry_after_s : null;
  const minutes = seconds ? Math.max(1, Math.ceil(seconds / 60)) : null;
  switch (err.code) {
    case 'VALIDATION_FAILED':
      return 'Check the number: it should be a 10-digit Indian mobile number.';
    case 'OTP_INVALID': {
      const left = typeof d.attempts_left === 'number' ? d.attempts_left : null;
      return left === 0
        ? 'That code is not right, and it can no longer be used. Ask for a new code.'
        : `That code is not right.${left !== null ? ` ${left} ${left === 1 ? 'try' : 'tries'} left.` : ''}`;
    }
    case 'OTP_EXPIRED':
      return 'This code has expired or was replaced. Ask for a new code.';
    case 'OTP_LOCKED':
      return `Too many wrong codes. Try again in ${minutes ?? 15} minutes.`;
    case 'OTP_COOLDOWN':
      return `Wait ${seconds ?? 30} seconds before asking for another code.`;
    case 'RATE_LIMITED':
      return `Too many attempts. Try again in ${minutes ?? 1} ${minutes === 1 ? 'minute' : 'minutes'}.`;
    case 'SERVICE_UNAVAILABLE':
      return 'Sign-in is briefly unavailable. Try again in a minute.';
    case 'COA_REQUIRED':
      return 'Enter your Council of Architecture registration number to continue.';
    case 'CATEGORY_INACTIVE':
      return 'One of your choices is no longer offered. Choose another.';
    case 'SERVICE_NOT_IN_CATEGORY':
      return 'Your categories changed. Review your services.';
    case 'PROFESSIONAL_PROFILE_EXISTS':
      return 'Your professional profile already exists.';
    case 'ROLE_REQUIRED':
      return 'Switch to your professional role to do this.';
    case 'DELETION_ALREADY_PENDING':
      return 'Deletion is already requested for this account.';
    case 'DELETION_PENDING':
      return 'This account is scheduled for deletion. Contact Tatva support to keep it.';
    case 'MAINTENANCE':
      return 'Tatva is being updated. Try again shortly.';
    default:
      return `We could not complete this. Try again. (Code: ${err.code})`;
  }
}
