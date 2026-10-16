import {
  ID_NUMBER_RULE_BY_DOC_TYPE,
  type IdNumberRule,
  type LegacyVerificationRequirementsSetting,
  type SlotRequirement,
  type VerificationDocType,
  VerificationRequirementsSetting,
  type VerificationRequirements,
} from '@tatva/contracts';

/**
 * The verification standard as one shape, whichever setting version is stored (D-P7-08). Pure:
 * no database. Version `fd1-default-1` onward is stored as slots; the old `placeholder-1` shape
 * from seed 001 is turned into the same slots so nothing downstream reads two shapes.
 */
export interface StandardDocument {
  docType: VerificationDocType;
  acceptsIdNumber: boolean;
  idNumberRule: IdNumberRule | null;
}

export interface StandardSlot {
  slot: string;
  required: SlotRequirement;
  documents: StandardDocument[];
}

export interface RequirementsStandard {
  version: string;
  isPlaceholder: boolean;
  slots: StandardSlot[];
  mimeAllowed: string[];
  maxPhotosPerDocument: number;
  referencesRequired: number;
  firstProject: { required: boolean; minAttachedPhotos: number };
}

/** Values the FD-1 default sets that the old placeholder shape did not carry (D-P7-05). */
const FD1_DEFAULTS = {
  mimeAllowed: ['image/jpeg', 'image/png', 'image/webp'],
  maxPhotosPerDocument: 2,
  firstProject: { required: true, minAttachedPhotos: 3 },
} as const;

/** The placeholder's business proof names and the P-01 names, against the SRS codes. */
const LEGACY_PROOF: Readonly<Record<string, VerificationDocType>> = {
  gst: 'gst_certificate',
  trade_licence: 'trade_licence',
  udyam: 'udyam_registration',
};
const P01_PROOF: Readonly<Partial<Record<VerificationDocType, string>>> = {
  gst_certificate: 'gst',
  trade_licence: 'trade_licence',
  udyam_registration: 'udyam',
};

function documentOf(docType: VerificationDocType, acceptsIdNumber?: boolean): StandardDocument {
  const rule = ID_NUMBER_RULE_BY_DOC_TYPE[docType];
  const accepts = acceptsIdNumber ?? rule !== null;
  return {
    docType,
    acceptsIdNumber: accepts && rule !== null,
    idNumberRule: accepts ? rule : null,
  };
}

export function requirementsStandard(
  setting: VerificationRequirementsSetting | LegacyVerificationRequirementsSetting,
): RequirementsStandard {
  const current = VerificationRequirementsSetting.safeParse(setting);
  if (current.success) {
    const s = current.data;
    return {
      version: s.version,
      isPlaceholder: s.is_placeholder,
      slots: s.slots.map((slot) => ({
        slot: slot.slot,
        required: slot.required,
        documents: slot.documents.map((d) => documentOf(d.doc_type, d.accepts_id_number)),
      })),
      mimeAllowed: [...s.mime_allowed],
      maxPhotosPerDocument: s.max_photos_per_document,
      referencesRequired: s.references.required,
      firstProject: {
        required: s.first_project.required,
        minAttachedPhotos: s.first_project.min_attached_photos,
      },
    };
  }
  const legacy = setting as LegacyVerificationRequirementsSetting;
  const slots: StandardSlot[] = [];
  for (const doc of legacy.documents) {
    const required: SlotRequirement = doc.required ? 'always' : 'when_business_name';
    if (doc.doc_type === 'government_photo_id') {
      slots.push({ slot: 'photo_id', required, documents: [documentOf('gov_photo_id')] });
    } else if (doc.doc_type === 'business_proof') {
      const types = (doc.one_of ?? Object.keys(LEGACY_PROOF))
        .map((k) => LEGACY_PROOF[k])
        .filter((t): t is VerificationDocType => Boolean(t));
      slots.push({ slot: 'business_proof', required, documents: types.map((t) => documentOf(t)) });
    }
  }
  const version = typeof legacy.version === 'string' ? legacy.version : 'placeholder-1';
  return {
    version,
    isPlaceholder: true,
    slots,
    mimeAllowed: [...FD1_DEFAULTS.mimeAllowed],
    maxPhotosPerDocument: FD1_DEFAULTS.maxPhotosPerDocument,
    referencesRequired: legacy.references_required,
    firstProject: { ...FD1_DEFAULTS.firstProject },
  };
}

/** Whether a slot is required for this professional: business proof only with a business name. */
export function slotRequiredFor(slot: StandardSlot, profile: { businessName: string | null }) {
  return slot.required === 'always' || Boolean(profile.businessName?.trim());
}

/**
 * The P-01 intro list (`GET /professionals/requirements`, D-DA-P-03) from the standard, in the
 * shape the app already reads: `government_photo_id`, and `business_proof` with `one_of`.
 * `required` is true only for slots every professional must fill.
 */
export function p01Requirements(
  standard: RequirementsStandard,
  minPortfolioImages: number,
): VerificationRequirements {
  const documents: VerificationRequirements['documents'] = [];
  for (const slot of standard.slots) {
    const required = slot.required === 'always';
    if (slot.slot === 'photo_id') {
      documents.push({ doc_type: 'government_photo_id', required });
    } else if (slot.slot === 'business_proof') {
      const oneOf = slot.documents
        .map((d) => P01_PROOF[d.docType])
        .filter((n): n is string => Boolean(n));
      documents.push({ doc_type: 'business_proof', one_of: oneOf, required });
    }
  }
  return {
    documents,
    references_required: standard.referencesRequired,
    min_portfolio_images: minPortfolioImages,
  };
}
