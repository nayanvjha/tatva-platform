/**
 * Indian mobile numbers (REQ-AUTH-002), ported from tatva-app/src/lib/phone.ts.
 * Accepts 10 digits with an optional +91, 91 or 0 prefix and any spacing; the number must
 * start with 6 to 9. Returns E.164 (+91XXXXXXXXXX) or null.
 */
export function normalisePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  let n = digits;
  if (n.length === 12 && n.startsWith('91')) n = n.slice(2);
  else if (n.length === 11 && n.startsWith('0')) n = n.slice(1);
  if (n.length !== 10 || !/^[6-9]/.test(n)) return null;
  return `+91${n}`;
}

/** "+91 98123 45670" for display to the number's owner only. */
export function displayPhone(e164: string): string {
  const n = e164.replace(/^\+91/, '');
  return `+91 ${n.slice(0, 5)} ${n.slice(5)}`;
}

/** Last two digits, the only part of a phone number ever returned by the API (08 §1.17 P-2). */
export function phoneLast2(e164: string): string {
  return e164.slice(-2);
}
