import * as SecureStore from 'expo-secure-store';
import {
  chipState,
  dayOnly,
  DRAFT_TTL_MS,
  gapsReason,
  lastUpdated,
  monthOnly,
  numberReason,
  ownerReasonText,
  reasonClause,
  resubmitReason,
  verificationDraft,
} from './verification';
import { slotPillFor, slotReady } from './verification-uploads';

jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: {} }));
jest.mock('expo-file-system', () => ({ UploadType: { MULTIPART: 1 }, File: class {} }));
jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' } }));
jest.mock('expo-image-picker', () => ({}));

const OWNER = '00000000-0000-4000-8000-000000000001';
const row = (phase: string, over: Record<string, unknown> = {}) =>
  ({
    phase,
    progress: 0,
    fileId: 'f',
    previewUri: null,
    size: null,
    message: null,
    ...over,
  }) as never;

describe('device draft (D-P7-07)', () => {
  beforeEach(() => SecureStore.deleteItemAsync('tatva.pro.p06-draft'));
  const slots = {
    photo_id: { docType: 'gov_photo_id' as const, photos: [{ fileId: 'a', size: 1 }] },
  };

  it('keeps file ids for 24 hours, for the same professional only', async () => {
    const now = 1_000_000;
    await verificationDraft.save(OWNER, slots, now);
    expect(await verificationDraft.read(OWNER, now + DRAFT_TTL_MS - 1)).toEqual({
      kind: 'fresh',
      draft: { owner: OWNER, savedAt: now, slots },
    });
    expect(await verificationDraft.read('someone-else', now)).toEqual({ kind: 'none' });
  });

  it('expires at 24 hours and forgets the draft', async () => {
    const now = 1_000_000;
    await verificationDraft.save(OWNER, slots, now);
    expect(await verificationDraft.read(OWNER, now + DRAFT_TTL_MS)).toEqual({
      kind: 'expired',
      slots: ['photo_id'],
    });
    expect(await verificationDraft.read(OWNER, now + DRAFT_TTL_MS)).toEqual({ kind: 'none' });
  });

  it('an empty draft is not stored; nothing typed is ever kept', async () => {
    await verificationDraft.save(OWNER, {}, 1);
    expect(await SecureStore.getItemAsync('tatva.pro.p06-draft')).toBeNull();
    await verificationDraft.save(OWNER, slots, 1);
    const raw = (await SecureStore.getItemAsync('tatva.pro.p06-draft')) ?? '';
    expect(raw).not.toMatch(/phone|name|relation|id_number/);
  });
});

describe('the disabled reason (main sheet)', () => {
  const base = { slots: [], requiredSlots: 2, numbers: [], references: 0, referencesRequired: 2 };
  it('names what is still missing, in order', () => {
    expect(gapsReason({ ...base, slots: ['photo_id', 'business_proof'], references: 2 })).toBe(
      'Add both documents and 2 references to submit.',
    );
    expect(gapsReason({ ...base, requiredSlots: 3, slots: ['a', 'b', 'c'], references: 2 })).toBe(
      'Add 3 documents and 2 references to submit.',
    );
    expect(gapsReason({ ...base, numbers: ['gstin'], references: 2 })).toBe(
      'Add the GSTIN and 2 references to submit.',
    );
    expect(gapsReason({ ...base, slots: ['business_proof'], references: 1 })).toBe(
      'Add the business proof and 1 more reference to submit.',
    );
    expect(gapsReason({ ...base, numbers: ['trade_licence'] })).toBe(
      'Add the trade licence number to submit.',
    );
    expect(gapsReason(base)).toBeNull();
  });
  it('resubmit mode says send', () => {
    expect(resubmitReason(1, 1)).toBe('Add the new copy and the reference to send.');
    expect(resubmitReason(2, 0, ['udyam'])).toBe(
      'Add the new copies and the Udyam registration number to send.',
    );
    expect(resubmitReason(0, 0)).toBeNull();
  });
  it('the number format line', () => {
    expect(numberReason('gstin')).toBe('Check the GSTIN to submit.');
  });
});

describe('slot pill', () => {
  it('one pill per slot: refused, uploading with percent, checking, ready, else not added', () => {
    expect(slotPillFor([])).toEqual({ key: 'not_added' });
    expect(slotPillFor([row('failed')])).toEqual({ key: 'not_added' });
    expect(slotPillFor([row('uploading', { progress: 0.42 })])).toEqual({
      key: 'uploading',
      percent: 42,
    });
    expect(slotPillFor([row('ready'), row('checking')])).toEqual({ key: 'checking' });
    expect(slotPillFor([row('ready'), row('blocked')])).toEqual({ key: 'system_refused' });
    expect(slotPillFor([row('ready'), row('ready')])).toEqual({ key: 'ready' });
    expect(slotReady([row('ready', { fileId: null })])).toBe(false);
  });
});

describe('header chip (D-P7-21, D-P7-22)', () => {
  const dash = (state: string, first: boolean) =>
    ({ chip: { state, first_session_after_decision: first } }) as never;
  it('shows the owner state, Verified only for the first session, then nothing', () => {
    expect(chipState('pending', null)).toBe('pending');
    expect(chipState('pending', dash('needs_more', false))).toBe('needs_more');
    expect(chipState('verified', dash('verified', true))).toBe('verified');
    expect(chipState('verified', dash('verified', false))).toBeNull();
    expect(chipState('verified', null)).toBeNull();
    expect(chipState(null, null)).toBeNull();
  });
});

describe('words and dates', () => {
  it('the phone words the unreadable reason for photos only (D-P7-99)', () => {
    expect(ownerReasonText('document_unreadable', null)).toBe(
      'We could not read this document. Upload a clear photo showing all four corners.',
    );
    expect(ownerReasonText('other', 'Photo of a screen.')).toBe('Photo of a screen.');
    expect(reasonClause(ownerReasonText('document_mismatch', null))).toBe(
      'the details on this document do not match your profile',
    );
  });
  it('days, months and Last updated in India time', () => {
    expect(dayOnly('2026-10-03T04:30:00.000Z')).toBe('3 Oct 2026');
    expect(monthOnly('2026-10-03T04:30:00.000Z')).toBe('Oct 2026');
    const at = Date.parse('2026-10-03T03:42:00.000Z');
    expect(lastUpdated(at, at + 60_000)).toBe('today, 9:12 am');
    expect(lastUpdated(at, at + 2 * DRAFT_TTL_MS)).toBe('Sat 3 Oct 2026, 9:12 am');
  });
});
