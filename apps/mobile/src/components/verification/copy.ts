import type { IdNumberRule, VerificationDocType } from '@tatva/contracts';
import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  Upload,
  type LucideIcon,
} from 'lucide-react-native';
import type { Tone } from '@/theme';

/**
 * Verification copy for the native kit (tatva-pro-verification main sheet, media-upload 23.7,
 * pro-onboarding India-first). Sheet copy is used word for word; lines the sheets mark PROPOSED
 * or PENDING COUNSEL are placeholders and never public (counsel L-6). Lines this build had to
 * write are marked in the decision log (D-P7-83 onward).
 */

/** Requirement slots as P-06 names them; a slot the setting adds later reads its own name. */
export const SLOT_COPY: Readonly<Record<string, { name: string; why: string; short: string }>> = {
  photo_id: {
    name: 'Government photo ID',
    why: 'Confirms you are who you say you are.',
    short: 'photo ID',
  },
  business_proof: {
    name: 'Business proof',
    why: 'Confirms your business is registered.',
    short: 'business proof',
  },
};

/** "work_address_proof" reads "Work address proof" until the standard names it. */
export function slotCopy(slot: string): { name: string; why: string; short: string } {
  const known = SLOT_COPY[slot];
  if (known) return known;
  const words = slot.replace(/_/g, ' ');
  const name = words.charAt(0).toUpperCase() + words.slice(1);
  return { name, why: '', short: words };
}

/** Document kinds: the radio labels and the row and item names. */
export const DOC_LABEL: Readonly<Record<VerificationDocType, string>> = {
  gov_photo_id: 'Government photo ID',
  gst_certificate: 'GST certificate',
  trade_licence: 'Trade licence',
  udyam_registration: 'Udyam registration',
};

/** The short name on an upload row: "Photo ID" for the photo ID, the kind otherwise. */
export const ROW_LABEL: Readonly<Record<VerificationDocType, string>> = {
  ...DOC_LABEL,
  gov_photo_id: 'Photo ID',
};

/**
 * The upload row label (main sheet "Photo ID, 1 photo"). With a second photo each row names
 * its place: "Photo ID, photo 1 of 2" (D-P7-83).
 */
export function photoRowLabel(docType: VerificationDocType, index: number, count: number): string {
  const kind = ROW_LABEL[docType];
  return count <= 1 ? `${kind}, 1 photo` : `${kind}, photo ${index + 1} of ${count}`;
}

/** P-11 and P-10 item names: "Business proof: GST certificate", "Government photo ID". */
export function itemName(docType: VerificationDocType): string {
  return docType === 'gov_photo_id'
    ? DOC_LABEL.gov_photo_id
    : `Business proof: ${DOC_LABEL[docType]}`;
}

/** The ID number field per rule (main sheet NUM): label and placeholder. */
export const NUMBER_FIELD: Readonly<Record<IdNumberRule, { label: string; placeholder: string }>> =
  {
    gstin: { label: 'GSTIN', placeholder: '15 characters' },
    udyam: { label: 'Udyam registration number', placeholder: 'UDYAM-XX-00-0000000' },
    trade_licence: { label: 'Trade licence number', placeholder: 'Up to 40 characters' },
  };

export const VERIFICATION_COPY = {
  privacyTitle:
    "Your documents are stored privately. Only Tatva's verification team can open them, and every view is recorded.",
  privacyMessage: 'They are never shown on your profile.',
  /** PENDING COUNSEL (MVP-D-072). */
  aadhaarCaption: 'If you use Aadhaar, upload a masked copy that shows only the last 4 digits.',
  upload: 'Upload',
  whichDocument: 'Which document?',
  chooseFirst: 'Choose the document first.',
  addAnotherPhoto: 'Add another photo',
  uploadExpired: 'This upload expired. Upload again.',
  fileRefused: 'Choose a photo (JPEG, PNG, HEIC or WebP) under 15 MB.',
  numberHelper: 'Stored encrypted. Never shown on your profile.',
  numberSaved: 'Saved. Not shown again.',
  numberFormat: 'Check the number format.',
  /** No sheet draws this refusal (D-P7-04); copy written for the build, D-P7-84. */
  numberAadhaar: "An Aadhaar number can't be used here. Enter the number on this document.",
  referenceNote: 'We may call your references to confirm your work. Please let them know.',
  referenceName: 'Name',
  referenceNamePlaceholder: 'Their full name',
  referencePhone: 'Mobile number',
  referencePhonePlaceholder: '10-digit mobile number',
  referenceRelation: 'How do they know your work?',
  referenceRelationPlaceholder: 'Client, 3 BHK interiors in Sector 56',
  /** pro-onboarding India-first helper, counsel placeholder (D-P7-30). */
  referencePhoneHelper:
    '[Counsel text: who will see this number and why.] Tatva staff use it once to confirm your work. Homeowners never see it.',
  referencePhoneFormat: 'Enter a 10-digit Indian mobile number.',
  referenceOwnNumber: "A reference can't be your own number.",
  referenceSameTwice: 'Give two different references.',
  /** Not drawn: written for the build (D-P7-84). */
  referenceNameShort: 'Enter their full name.',
  referenceRelationShort: 'Say how they know your work.',
  noteFromTatva: 'Note from Tatva',
  cameraOffTitle: 'Camera access is off',
  cameraOffBody:
    'Allow camera access in settings to take a photo, or choose a photo you already have.',
  openSettings: 'Open settings',
  takePhoto: 'Take a photo',
  choosePhotos: 'Choose from photos',
  sourceCaption:
    'A clear photo of the whole document, all four corners in view. JPEG, PNG, HEIC or WebP under 15 MB.',
  guideTitle: 'Take a clear photo',
  guideTips: [
    'Place the document on a flat, plain surface.',
    'Keep all four corners inside the frame.',
    'Avoid glare and shadows. Text should be readable.',
  ],
  /** PENDING COUNSEL, photo ID only (media-upload frame 2). */
  guideAadhaar: 'If you use Aadhaar, upload a masked Aadhaar that shows only the last 4 digits.',
  openCamera: 'Open camera',
  reviewTitle: 'Can you read everything?',
  reviewCaption: 'All four corners visible. No blur or glare.',
  usePhoto: 'Use this photo',
  retake: 'Retake',
  statsOff: 'Stats appear once you are verified',
  statsViews: 'Profile views, last 7 days',
  statsEnquiries: 'Enquiries, last 7 days',
  notGuarantee:
    'Verification is not a guarantee of work quality. Homeowners read that beside these facts.',
  neverSee: 'Homeowners never see your documents, numbers or references.',
} as const;

export interface PillSpec {
  tone: Tone;
  icon: LucideIcon;
  label: string;
}

/**
 * One pill per slot or item (main sheet PL): five system states before submit and four
 * decisions after it. "Uploading" carries its percent.
 */
export const SLOT_PILL = {
  not_added: { tone: 'neutral', icon: CircleDashed, label: 'Not added' },
  uploading: { tone: 'info', icon: Upload, label: 'Uploading' },
  checking: { tone: 'info', icon: LoaderCircle, label: 'Checking file' },
  ready: { tone: 'success', icon: CircleCheck, label: 'Ready' },
  system_refused: { tone: 'danger', icon: ShieldAlert, label: 'Not accepted' },
  in_review: { tone: 'info', icon: Clock, label: 'In review' },
  accepted: { tone: 'success', icon: CircleCheck, label: 'Accepted' },
  needs_new_copy: { tone: 'warning', icon: CircleAlert, label: 'Needs a new copy' },
  not_accepted: { tone: 'danger', icon: CircleX, label: 'Not accepted' },
} as const satisfies Record<string, PillSpec>;
export type SlotPillKey = keyof typeof SLOT_PILL;

export function slotPill(key: SlotPillKey, percent?: number): PillSpec {
  const spec = SLOT_PILL[key];
  return key === 'uploading' && percent !== undefined
    ? { ...spec, label: `Uploading ${percent}%` }
    : spec;
}

/** The owner state labels (06 §3.6, D-P7-21) for the chip, banner and P-11. */
export const OWNER_STATE = {
  not_started: { tone: 'neutral', icon: CircleDashed, label: 'Not started' },
  pending: { tone: 'info', icon: Clock, label: 'In review' },
  needs_more: { tone: 'warning', icon: CircleAlert, label: 'Needs more from you' },
  verified: { tone: 'success', icon: ShieldCheck, label: 'Verified' },
  rejected: { tone: 'danger', icon: CircleX, label: 'Not approved' },
  suspended: { tone: 'danger', icon: Ban, label: 'Suspended' },
} as const satisfies Record<string, PillSpec>;
export type OwnerState = keyof typeof OWNER_STATE;
