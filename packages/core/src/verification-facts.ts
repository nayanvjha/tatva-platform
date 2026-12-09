/**
 * What homeowners read about a verified professional (H-32 verified line, H-33 rows, WEB-PROFILE
 * verification section), shared by the app, the web and P-11's "What homeowners see". Types and
 * dates only: never a number, a reference name or a document (DISCOVERY-014, PROFILE-017).
 * Dates are India time, built by hand so Hermes and Node print the same text (as apps/mobile
 * lib/dates.ts).
 */

export type PublicDocType =
  'gov_photo_id' | 'gst_certificate' | 'trade_licence' | 'udyam_registration';

/** Document kinds as the sheets name them. */
export const DOC_LABEL: Readonly<Record<PublicDocType, string>> = {
  gov_photo_id: 'Government photo ID',
  gst_certificate: 'GST certificate',
  trade_licence: 'Trade licence',
  udyam_registration: 'Udyam registration',
};

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NUMBER_WORD = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];

function ist(iso: string): Date {
  return new Date(Date.parse(iso) + IST_OFFSET_MS);
}

/** "Wed 12 Aug 2026" in India time (F-28). */
export function istDay(iso: string): string {
  const d = ist(iso);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "Aug 2026" in India time. */
export function istMonth(iso: string): string {
  const d = ist(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const word = (n: number) => NUMBER_WORD[n] ?? String(n);

/** The facts the public payload carries (VerificationFacts plus the P8 additions). */
export interface PublicFactsInput {
  verified_at: string | null;
  checked_doc_types: readonly PublicDocType[];
  coa_checked_at: string | null;
}

/**
 * P-11's "What homeowners see" lines (P7, moved here unchanged in P8 phase 3.1): one line per
 * checked document, the references, and the Council of Architecture check, each with its month.
 */
export function publicFacts(facts: PublicFactsInput, references: number): string[] {
  const month = facts.verified_at ? ` Checked ${istMonth(facts.verified_at)}.` : '';
  const out: string[] = [];
  for (const t of facts.checked_doc_types) {
    out.push(
      t === 'gov_photo_id'
        ? `Government photo ID: name and photo match the profile.${month}`
        : `Business proof (${DOC_LABEL[t]}): business is registered.${month}`,
    );
  }
  if (references > 0) {
    out.push(
      `${word(references)} ${references === 1 ? 'reference' : 'references'}: contacted and confirmed.${month}`,
    );
  }
  if (facts.coa_checked_at) {
    out.push(`Council of Architecture registration: checked ${istMonth(facts.coa_checked_at)}.`);
  }
  return out;
}

/** One check as the public payload carries it (`ProfessionalProfile.verification.checks`). */
export interface PublicCheck {
  kind: 'gov_photo_id' | 'business_proof' | 'references' | 'coa';
  doc_type: PublicDocType | null;
  count: number | null;
  checked_at: string | null;
}

/** One H-33 row: title, one line of meaning, and the date line. */
export interface CheckRow {
  key: PublicCheck['kind'];
  title: string;
  meaning: string;
  checked: string;
}

/**
 * H-33 and WEB-PROFILE rows in the sheet's order (photo ID, business proof, references, COA).
 * The date line is "Checked on Wed 12 Aug 2026" (F-28, D-P8-36); a check with no date of its own
 * falls back to the verification month ("Checked Aug 2026", the "Month and year only" frame).
 */
export function checkRows(checks: readonly PublicCheck[], verifiedAt: string | null): CheckRow[] {
  const order: PublicCheck['kind'][] = ['gov_photo_id', 'business_proof', 'references', 'coa'];
  const fallback = verifiedAt ? `Checked ${istMonth(verifiedAt)}` : '';
  return [...checks]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
    .map((c) => {
      const checked = c.checked_at ? `Checked on ${istDay(c.checked_at)}` : fallback;
      switch (c.kind) {
        case 'gov_photo_id':
          return {
            key: c.kind,
            title: 'Government photo ID',
            meaning: 'Name and photo match the profile.',
            checked,
          };
        case 'business_proof':
          return {
            key: c.kind,
            title: c.doc_type ? `Business proof (${DOC_LABEL[c.doc_type]})` : 'Business proof',
            meaning: 'The business is registered.',
            checked,
          };
        case 'references': {
          const n = c.count ?? 0;
          return {
            key: c.kind,
            title: `${word(n)} ${n === 1 ? 'reference' : 'references'}`,
            meaning: 'Contacted and confirmed.',
            checked,
          };
        }
        case 'coa':
          return {
            key: c.kind,
            title: 'Council of Architecture registration',
            meaning: 'Registration checked by our team.',
            checked,
          };
      }
    });
}

/**
 * MVP-D-132 (MVP-T1, MVP-T2-4): a professional counts as verified only while their verification
 * status is `verified` today. A past `verified_at` alone (verification since suspended, rejected or
 * sent back for more) never counts. Every verified mark and every verified-only action reads this.
 */
export function isVerifiedNow(status: string | null | undefined): boolean {
  return status === 'verified';
}

/**
 * The verified line on H-32 and WEB-PROFILE: "Verified by Tatva: identity and business checked,
 * Aug 2026" (DISCOVERY-012). Names only the checks that were done; null when not verified.
 */
export function verifiedLine(
  checks: readonly PublicCheck[],
  verifiedAt: string | null,
): string | null {
  if (!verifiedAt) return null;
  const parts: string[] = [];
  if (checks.some((c) => c.kind === 'gov_photo_id')) parts.push('identity');
  if (checks.some((c) => c.kind === 'business_proof')) parts.push('business');
  if (checks.some((c) => c.kind === 'coa')) parts.push('registration');
  const month = istMonth(verifiedAt);
  if (parts.length === 0) return `Verified by Tatva, ${month}`;
  const list =
    parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return `Verified by Tatva: ${list} checked, ${month}`;
}
