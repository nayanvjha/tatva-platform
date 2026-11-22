/**
 * Web AI helpers need web sign-in (DS-008), so the pages exist only with `WEB_MEMBER_SIGNIN=on`, as
 * the supplier area and the Plan Studio account pages. Which helpers show is the API's flags
 * (`GET /app/features`) and AI status, read on load.
 */
export function aiPagesEnabled(env: Record<string, string | undefined>): boolean {
  return env.WEB_MEMBER_SIGNIN === 'on';
}
