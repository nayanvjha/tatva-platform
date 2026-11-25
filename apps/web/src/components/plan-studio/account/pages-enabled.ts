import { webFlagOn, memberSignInOn } from '@/lib/web-features';

/**
 * BF-081 (DS-008, DS-009): the sign-in, account and home projects pages exist only with the Plan
 * Studio on and `WEB_MEMBER_SIGNIN=on` (off unless set). Otherwise they answer 404.
 */
export function accountPagesEnabled(env: Record<string, string | undefined>): boolean {
  return webFlagOn('plan_generation', env) && memberSignInOn(env);
}

/** DS-008 task 12: the page to return to after sign-in, only inside the Plan Studio. */
export function safeNext(next: string | string[] | undefined): string {
  const v = Array.isArray(next) ? next[0] : next;
  if (!v || !v.startsWith('/studio/plan') || v.startsWith('//') || /[\\\s]/.test(v))
    return '/studio/plan';
  return v;
}
