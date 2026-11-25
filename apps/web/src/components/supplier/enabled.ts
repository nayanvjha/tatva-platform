/**
 * EC-017: the supplier area and the member's enquiry pages need web sign-in (DS-008); they use the
 * one gate, `memberSignInOn` in `@/lib/web-features` (G-03, TD-36). Whether suppliers are switched
 * on is the API's `supplier_onboarding` flag, which the pages read on load.
 */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
