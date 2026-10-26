/**
 * MB-6 rights completeness (21/07 section 9.1, prompt 07 section 5.4). A file whose source is
 * external (`licensed`) or commissioned (`tatva_owned`) must carry the fields its kind requires;
 * one missing field holds it for staff (`moderation_status = 'flagged'`) and it never becomes
 * public. `user_upload` and `ai_output` files have no rights record and are always complete here.
 */

export type RightsSourceKind = 'user_upload' | 'ai_output' | 'licensed' | 'tatva_owned';

/** A plain view of the rights record (`RightsRecord` in `@tatva/contracts` is the schema). */
export interface RightsFields {
  licence_id?: string;
  source_url?: string;
  source_id?: string;
  author?: string;
  author_url?: string;
  attribution_text?: string;
  pulled_at?: string;
  expires_at?: string;
  review_due_at?: string;
  model_release?: { present: boolean; document_file_id?: string };
  restrictions?: string;
}

/** Required fields per source kind, in the order 21/07 section 9.1 lists them. */
export const RIGHTS_REQUIRED: Readonly<Record<'licensed' | 'tatva_owned', readonly string[]>> = {
  licensed: [
    'licence_id',
    'source_url',
    'source_id',
    'author',
    'attribution_text',
    'pulled_at',
    'review_due_at',
  ],
  tatva_owned: ['licence_id', 'author', 'model_release'],
};

/** Licences each source kind may carry: commissions are Tatva's, everything else is external. */
const TATVA_LICENCES = new Set(['tatva-commission', 'tatva-assignment']);

const present = (v: unknown) =>
  v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '');

export function rightsCompleteness(
  sourceKind: RightsSourceKind,
  rights: RightsFields | null | undefined,
): { complete: boolean; missing: string[] } {
  if (sourceKind !== 'licensed' && sourceKind !== 'tatva_owned') {
    return { complete: true, missing: [] };
  }
  const record = (rights ?? {}) as Record<string, unknown>;
  const missing = RIGHTS_REQUIRED[sourceKind].filter((field) => !present(record[field]));
  // A licence that does not fit the kind counts as missing: a licensed file cannot claim a Tatva
  // commission, and a commission cannot claim a stock licence.
  const licence = record.licence_id;
  if (typeof licence === 'string' && !missing.includes('licence_id')) {
    const tatva = TATVA_LICENCES.has(licence);
    if ((sourceKind === 'tatva_owned') !== tatva) missing.push('licence_id');
  }
  return { complete: missing.length === 0, missing };
}
