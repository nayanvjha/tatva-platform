/**
 * EC-017: the supplier area and the member's enquiry pages need web sign-in (DS-008), so they exist
 * only with `WEB_MEMBER_SIGNIN=on`, as the Plan Studio account pages. Whether suppliers are switched
 * on is the API's `supplier_onboarding` flag, which the pages read on load.
 */
export function supplierPagesEnabled(env: Record<string, string | undefined>): boolean {
  return env.WEB_MEMBER_SIGNIN === 'on';
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
