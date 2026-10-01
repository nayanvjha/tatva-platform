/**
 * Staff password policy (08 §4.1.3): at least 12 characters (schema), not a common or breached
 * pattern, and not built from the person's own email. A short local list catches the obvious
 * cases; a full breached-password check (k-anonymity range query) is a P16 hardening item.
 */
const COMMON = [
  'password',
  'passw0rd',
  'qwerty',
  '123456',
  '12345678',
  '1234567890',
  'admin',
  'welcome',
  'letmein',
  'iloveyou',
  'tatva',
  'gurugram',
  'india123',
  'changeme',
  'secret',
];

export function violatesPasswordPolicy(password: string, email: string): boolean {
  const lower = password.toLowerCase();
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (new Set(lower).size < 5) return true; // e.g. "aaaaaaaaaaaa"
  if (local.length >= 4 && lower.includes(local)) return true;
  return COMMON.some(
    (c) => lower.replace(/[^a-z0-9]/g, '').includes(c) && lower.length < c.length + 6,
  );
}
