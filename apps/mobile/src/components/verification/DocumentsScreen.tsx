import {
  FileStatus,
  ResubmitVerification,
  SubmitVerification,
  VerificationStatusView,
  type IdNumberRule,
  type VerificationDocType,
  type VerificationRequirementsDetail,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { Lock } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Keyboard, StyleSheet, View, type ScrollView } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDay } from '@/lib/dates';
import { saveProblem, useProfessionalRole, useRateLimit } from '@/lib/pro-onboarding';
import { saveStep } from '@/lib/professional';
import { pickImage, type PickedImage } from '@/lib/upload';
import {
  gapsReason,
  numberReason,
  ownerReasonText,
  P06_COPY as P,
  reasonClause,
  resubmitReason,
  useVerificationRequirements,
  useVerificationStatus,
  verificationDraft,
  type DraftSlot,
} from '@/lib/verification';
import {
  slotPillFor,
  slotReady,
  useDocumentUploads,
  type DocPhoto,
} from '@/lib/verification-uploads';
import { size, space } from '@/theme';
import { Button } from '../Button';
import { FieldMessage } from '../FieldMessage';
import { Row } from '../Layout';
import { Dialog, useToast } from '../Overlays';
import { Bone, Bones, LinkAction } from '../pro/parts';
import { ProScreen, StepAction } from '../pro/ProScreen';
import { Banner, ErrorState, useOffline } from '../States';
import { Text } from '../Text';
import type { UploadRowState } from '../UploadRow';
import { DocumentGuidanceSheet, DocumentReviewSheet, DocumentSourceSheet } from './CaptureSheets';
import {
  DOC_LABEL,
  itemName,
  slotCopy,
  slotPill,
  VERIFICATION_COPY as C,
  type PillSpec,
} from './copy';
import {
  AadhaarCaption,
  CameraOffNotice,
  DocumentKindRadios,
  DocumentPhotos,
  DocumentSlot,
  SlotMessage,
  SlotUploadButton,
} from './DocumentSlot';
import { idNumberProblem, IdNumberField } from './IdNumberField';
import { OwnDocumentView, type OwnPhoto } from './OwnDocumentView';
import {
  EMPTY_REFERENCE,
  ReferenceFields,
  referenceProblems,
  type ReferenceDraft,
  type ReferenceErrors,
  type ReferenceField,
} from './ReferenceFields';
import { RoleSwitchCard } from './RoleSwitchCard';
import { TatvaNote } from './StatusParts';
import { offerPushPrompt } from '@/lib/push';
import { trackProStep } from '@/lib/onboarding-events';

type Requirements = VerificationRequirementsDetail;
type ReqSlot = Requirements['slots'][number];
type CaseDoc = NonNullable<VerificationStatusView['current_case']>['documents'][number];
type CaseRef = NonNullable<VerificationStatusView['current_case']>['references'][number];

/** The guidance sheet shows the first time "Take a photo" is chosen in a session (23.7). */
let guidedThisSession = false;
/** Tests start a fresh session. */
export const resetGuidance = () => {
  guidedThisSession = false;
};

const referenceComplete = (r: ReferenceDraft) =>
  r.name.trim().length >= 2 && r.relation.trim().length >= 2 && r.phone.length === 10;

const docOf = (slot: ReqSlot | undefined, kind: VerificationDocType | null) =>
  slot && kind ? slot.documents.find((d) => d.doc_type === kind) : undefined;

const numberRule = (slot: ReqSlot | undefined, kind: VerificationDocType | null) => {
  const d = docOf(slot, kind);
  return d?.accepts_id_number ? d.id_number_rule : null;
};

/** Server rule names on 400 VALIDATION_FAILED, as the fields word them. */
function fieldMessages(err: unknown): {
  numbers: Record<number, string>;
  refs: Record<number, string>;
} {
  const out = { numbers: {} as Record<number, string>, refs: {} as Record<number, string> };
  if (!(err instanceof ApiError) || err.code !== 'VALIDATION_FAILED') return out;
  const fields = (err.details.fields ?? []) as { path: string; rule: string }[];
  for (const f of fields) {
    const doc = /^documents\.(\d+)\.id_number$/.exec(f.path);
    const ref = /^references\.(\d+)\.phone$/.exec(f.path);
    if (doc) {
      out.numbers[Number(doc[1])] =
        f.rule === 'aadhaar_not_accepted' ? C.numberAadhaar : C.numberFormat;
    } else if (ref) {
      out.refs[Number(ref[1])] =
        f.rule === 'own_number'
          ? C.referenceOwnNumber
          : f.rule === 'same_phone_twice'
            ? C.referenceSameTwice
            : C.referencePhoneFormat;
    }
  }
  return out;
}

type Problem =
  | { kind: 'failed' }
  | { kind: 'rate'; minutes: number }
  | { kind: 'checking' }
  | { kind: 'accepted' }
  | { kind: 'missing'; names: string[]; slots: string[]; refs: number[]; firstProject: boolean };

/**
 * P-06 Verification documents (tatva-pro-verification main sheet, every state; media-upload
 * 23.7 for capture). The slots come from the requirements setting, so the list grows without
 * code; each slot is one DocumentSlot with one pill, its kind radios, its photos and its number.
 * Two references follow. "Submit for review" stays disabled and says why until everything is in.
 * The same screen runs in onboarding ("Step 6 of 7", success continues to P-07 with the toast)
 * and pushed from P-10 or P-11 (success replaces it with P-11). With a case sent back it opens in
 * resubmit mode; with a case in review it is read-only; "Finish later" keeps the uploaded files
 * on this phone for 24 hours (D-P7-07).
 */
export function DocumentsScreen({ onboarding }: { onboarding: boolean }) {
  const toast = useToast();
  const offline = useOffline();
  const role = useProfessionalRole();
  const { forget } = useAuth();
  const navigation = useNavigation();
  const params = useLocalSearchParams<{ mode?: string }>();
  const requirements = useVerificationRequirements();
  const status = useVerificationStatus();
  const uploads = useDocumentUploads();
  const rate = useRateLimit();
  const scroll = useRef<ScrollView>(null);
  const owner = role.me?.id ?? null;

  const refreshRequirements = requirements.refresh;
  useFocusEffect(
    useCallback(() => {
      // Back from P-12 with a COA number or a business name: read the standard again.
      refreshRequirements();
    }, [refreshRequirements]),
  );

  const req = requirements.req;
  const view = status.view;
  const current = view?.current_case ?? null;
  const mode: 'form' | 'resubmit' | 'read_only' | 'nothing' | null = !view
    ? null
    : current?.status === 'needs_more'
      ? 'resubmit'
      : view.verification_status === 'verified' || view.verification_status === 'suspended'
        ? 'nothing'
        : current?.status === 'pending'
          ? 'read_only'
          : params.mode === 'resubmit'
            ? 'nothing'
            : 'form';
  const lastRejection =
    view?.verification_status === 'rejected'
      ? current?.status === 'rejected'
        ? { code: current.decision_reason_code, note: current.decision_note }
        : view.last_rejection
          ? { code: view.last_rejection.reason_code, note: view.last_rejection.note }
          : null
      : null;

  // Slots in this form: the required ones (business proof only with a business name, D-P7-05);
  // in resubmit mode one per flagged document, keyed by the document id.
  const formSlots = useMemo(() => (req?.slots ?? []).filter((s) => s.required_for_me), [req]);
  const flaggedDocs = useMemo(
    () =>
      mode === 'resubmit' && current
        ? current.documents.filter((d) => d.status === 'needs_more' || d.status === 'rejected')
        : [],
    [mode, current],
  );
  const acceptedDocs =
    mode === 'resubmit' && current
      ? current.documents.filter((d) => d.status !== 'needs_more' && d.status !== 'rejected')
      : [];
  const flaggedRefs: CaseRef[] =
    mode === 'resubmit' && current ? current.references.filter((r) => r.needs_replacement) : [];
  const keptRefs: CaseRef[] =
    mode === 'resubmit' && current ? current.references.filter((r) => !r.needs_replacement) : [];

  // Form state.
  const [kinds, setKinds] = useState<Record<string, VerificationDocType | null>>({});
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const [refs, setRefs] = useState<ReferenceDraft[]>([]);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [serverNumbers, setServerNumbers] = useState<Record<string, string>>({});
  const [serverRefs, setServerRefs] = useState<Record<number, string>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refused, setRefused] = useState<Record<string, boolean>>({});
  const [expired, setExpired] = useState<Set<string>>(new Set());
  const [cameraDenied, setCameraDenied] = useState<Record<string, boolean>>({});
  const [sheet, setSheet] = useState<{
    kind: 'source' | 'guide' | 'review';
    slot: string;
    index: number;
    picked?: PickedImage;
  } | null>(null);
  const [removing, setRemoving] = useState<{ slot: string; index: number } | null>(null);
  const [kindChange, setKindChange] = useState<{
    slot: string;
    from: VerificationDocType;
    to: VerificationDocType;
  } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [ownView, setOwnView] = useState<{ title: string; photo: OwnPhoto } | null>(null);
  const [keyboard, setKeyboard] = useState(false);
  const idempotency = useRef<{ body: string; key: string } | null>(null);

  // One kind per slot: a slot with a single document needs no choice.
  const slotKey = (d: CaseDoc) => `doc:${d.id}`;
  const reqSlot = (slot: string) => req?.slots.find((s) => s.slot === slot);
  const kindFor = (slot: string): VerificationDocType | null => {
    if (kinds[slot] !== undefined) return kinds[slot] ?? null;
    if (slot.startsWith('doc:'))
      return flaggedDocs.find((d) => slotKey(d) === slot)?.doc_type ?? null;
    const s = reqSlot(slot);
    return s && s.documents.length === 1 ? s.documents[0]!.doc_type : null;
  };
  const reqSlotFor = (slot: string) =>
    slot.startsWith('doc:')
      ? reqSlot(flaggedDocs.find((d) => slotKey(d) === slot)?.slot ?? '')
      : reqSlot(slot);

  // References: as many as the standard asks for (form), or one per reference sent back.
  const refCount = mode === 'resubmit' ? flaggedRefs.length : (req?.references.required ?? 0);
  if (refs.length !== refCount) {
    // Adjusted during render when the standard or the mode is known.
    setRefs(Array.from({ length: refCount }, (_, i) => refs[i] ?? { ...EMPTY_REFERENCE }));
  }

  // The device draft: restored once in form mode, then kept in step with the Ready files.
  const restored = useRef(false);
  // Nothing is saved over the draft until it has been read back (SecureStore is asynchronous).
  const draftRead = useRef(false);
  useEffect(() => {
    if (mode !== 'form' || !owner || !req || restored.current) return;
    restored.current = true;
    const restore = verificationDraft.read(owner).then(async (read) => {
      if (read.kind === 'expired') {
        setExpired(new Set(read.slots));
        return;
      }
      if (read.kind !== 'fresh') return;
      const gone: string[] = [];
      for (const [slot, saved] of Object.entries(read.draft.slots)) {
        const s = reqSlot(slot);
        if (!s || !s.documents.some((d) => d.doc_type === saved.docType)) continue;
        const alive = await Promise.all(
          saved.photos.map((p) =>
            api
              .request(`/files/${p.fileId}/status`, { schema: FileStatus })
              .then((st) => st.ready)
              .catch(() => false),
          ),
        );
        if (alive.every(Boolean)) {
          setKinds((k) => ({ ...k, [slot]: saved.docType }));
          uploads.restore(slot, saved.photos);
        } else gone.push(slot);
      }
      if (gone.length) setExpired(new Set(gone));
    });
    void restore.finally(() => {
      draftRead.current = true;
    });
    // Restore once per screen; the requirements are read before it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, owner, req]);

  const readyDraft = useMemo(() => {
    const out: Record<string, DraftSlot> = {};
    for (const s of formSlots) {
      const photos = uploads.photos(s.slot);
      const kind = kindFor(s.slot);
      if (kind && slotReady(photos)) {
        out[s.slot] = {
          docType: kind,
          photos: photos.map((p) => ({ fileId: p.fileId!, size: p.size })),
        };
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploads.slots, kinds, formSlots]);
  const draftJson = JSON.stringify(readyDraft);
  useEffect(() => {
    if (mode !== 'form' || !owner || !draftRead.current) return;
    void verificationDraft.save(owner, readyDraft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftJson, mode, owner]);

  // The action bar hides while the keyboard is up (main sheet "Keyboard open").
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Leaving with an upload running asks first (Back, Android back, gesture, "Finish later").
  const movingRef = useRef(0);
  useEffect(() => {
    movingRef.current = uploads.moving;
  }, [uploads.moving]);
  const pendingLeave = useRef<(() => void) | null>(null);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (movingRef.current === 0) return;
        e.preventDefault();
        pendingLeave.current = () => navigation.dispatch(e.data.action);
        setLeaving(true);
      }),
    [navigation],
  );

  // Back from Settings with camera access granted: the notice goes.
  const anyDenied = Object.values(cameraDenied).some(Boolean);
  useEffect(() => {
    if (!anyDenied) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' || !ImagePicker.getCameraPermissionsAsync) return;
      void ImagePicker.getCameraPermissionsAsync()
        .then((p) => p.granted && setCameraDenied({}))
        .catch(() => undefined);
    });
    return () => sub.remove();
  }, [anyDenied]);

  // ---- Capture -------------------------------------------------------------------------------

  const addPhoto = (slot: string, index: number, picked: PickedImage) => {
    setProblem(null);
    setExpired((e) => {
      if (!e.has(slot)) return e;
      const next = new Set(e);
      next.delete(slot);
      return next;
    });
    const refusal = uploads.add(slot, index, picked);
    setRefused((r) => ({ ...r, [slot]: refusal !== null }));
  };

  async function openCamera(slot: string, index: number) {
    try {
      const picked = await pickImage('camera');
      if (picked === 'denied') {
        setCameraDenied((d) => ({ ...d, [slot]: true }));
        setSheet(null);
        return;
      }
      setCameraDenied((d) => ({ ...d, [slot]: false }));
      setSheet(picked ? { kind: 'review', slot, index, picked } : null);
    } catch {
      setCameraDenied((d) => ({ ...d, [slot]: true }));
      setSheet(null);
    }
  }

  async function openLibrary(slot: string, index: number) {
    try {
      const picked = await pickImage('library');
      if (picked && picked !== 'denied') addPhoto(slot, index, picked);
    } finally {
      setSheet(null);
    }
  }

  function takePhoto(slot: string, index: number) {
    if (!guidedThisSession) {
      guidedThisSession = true;
      setSheet({ kind: 'guide', slot, index });
      return;
    }
    void openCamera(slot, index);
  }

  // ---- Rules ---------------------------------------------------------------------------------

  const touchedFn = (i: number, f: ReferenceField) => touched.has(`${i}:${f}`);
  const ownErrors = referenceProblems(refs, null, touchedFn);
  const refErrors: ReferenceErrors[] = refs.map((_, i) => ({
    ...ownErrors[i],
    ...(serverRefs[i] ? { phone: serverRefs[i] } : {}),
  }));

  const activeSlots = mode === 'resubmit' ? flaggedDocs.map(slotKey) : formSlots.map((s) => s.slot);
  const numberProblems = activeSlots
    .map((slot) => {
      const rule = numberRule(reqSlotFor(slot), kindFor(slot));
      const value = numbers[slot] ?? '';
      const problemText = serverNumbers[slot] ?? (rule ? idNumberProblem(rule, value) : null);
      return rule && problemText ? rule : null;
    })
    .filter((r): r is IdNumberRule => r !== null);
  const coaMissing = mode === 'form' && !!req?.coa.required_for_me && !req.coa.number_on_profile;

  const missingSlots = activeSlots.filter((s) => !kindFor(s) || !slotReady(uploads.photos(s)));
  const missingNumbers: IdNumberRule[] = [];
  for (const s of activeSlots) {
    const rule = numberRule(reqSlotFor(s), kindFor(s));
    if (rule && slotReady(uploads.photos(s)) && !(numbers[s] ?? '').trim()) {
      missingNumbers.push(rule);
    }
  }
  const incompleteRefs = refs.filter((r) => !referenceComplete(r)).length;

  const reason: string | null = offline
    ? P.offline
    : rate.limited && rate.minutes
      ? P.rateReason(rate.minutes)
      : refErrors.some((e) => e.phone)
        ? P.referenceNumbers
        : refErrors.some((e) => e.name || e.relation)
          ? P.referenceFix
          : numberProblems[0]
            ? numberReason(numberProblems[0])
            : coaMissing
              ? P.coaReason
              : mode === 'resubmit'
                ? resubmitReason(missingSlots.length, incompleteRefs, missingNumbers)
                : gapsReason({
                    slots: missingSlots,
                    requiredSlots: activeSlots.length,
                    numbers: missingNumbers,
                    references: incompleteRefs,
                    referencesRequired: refCount,
                  });
  const blocked = !!reason || uploads.busy || submitting;

  // ---- Submit --------------------------------------------------------------------------------

  const photosOf = (slot: string) => uploads.photos(slot);
  const numberFor = (slot: string) => {
    const rule = numberRule(reqSlotFor(slot), kindFor(slot));
    const v = (numbers[slot] ?? '').trim();
    return rule && v ? { id_number: v } : {};
  };
  const phone = (r: ReferenceDraft) => `+91${r.phone}`;

  function buildBody(): { path: string; body: unknown } {
    if (mode === 'resubmit') {
      const body = ResubmitVerification.parse({
        documents: flaggedDocs.map((d) => {
          const photos = photosOf(slotKey(d));
          return {
            replaces_document_id: d.id,
            file_id: photos[0]!.fileId!,
            ...(photos[1]?.fileId ? { back_file_id: photos[1].fileId } : {}),
            ...numberFor(slotKey(d)),
          };
        }),
        references: flaggedRefs.map((r, i) => ({
          replaces_index: r.index,
          name: refs[i]!.name.trim(),
          phone: phone(refs[i]!),
          relation: refs[i]!.relation.trim(),
        })),
      });
      return { path: '/professionals/me/verification/documents', body };
    }
    const body = SubmitVerification.parse({
      documents: formSlots.map((s) => {
        const photos = photosOf(s.slot);
        return {
          slot: s.slot,
          doc_type: kindFor(s.slot)!,
          file_id: photos[0]!.fileId!,
          ...(photos[1]?.fileId ? { back_file_id: photos[1].fileId } : {}),
          ...numberFor(s.slot),
        };
      }),
      references: refs.map((r) => ({
        name: r.name.trim(),
        phone: phone(r),
        relation: r.relation.trim(),
      })),
    });
    return { path: '/professionals/me/verification', body };
  }

  function showMissing(details: Record<string, unknown>) {
    const slots = (details.slots as string[] | undefined) ?? [];
    const missingRefsCount = Number(details.references_missing ?? 0);
    const firstProject = details.first_project === true;
    const refIdx = Array.from(
      { length: Math.min(missingRefsCount, refs.length) },
      (_, i) => refs.length - missingRefsCount + i,
    ).filter((i) => i >= 0);
    const names = [
      ...slots.map((s) => slotCopy(s).name),
      ...refIdx.map((i) => `Reference ${i + 1}`),
      ...(firstProject ? [P.firstProject] : []),
    ];
    setProblem({ kind: 'missing', names, slots, refs: refIdx, firstProject });
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  async function submit() {
    // Validated on blur and again at submit (main sheet "Field errors, references").
    const all = referenceProblems(refs, null);
    if (all.some((e) => Object.keys(e).length > 0)) {
      setTouched(
        new Set(refs.flatMap((_, i) => ['name', 'phone', 'relation'].map((f) => `${i}:${f}`))),
      );
      return;
    }
    let request: { path: string; body: unknown };
    try {
      request = buildBody();
    } catch {
      setProblem({ kind: 'failed' });
      return;
    }
    const json = JSON.stringify(request.body);
    if (idempotency.current?.body !== json) idempotency.current = { body: json, key: uuidV4() };
    setSubmitting(true);
    setProblem(null);
    setServerNumbers({});
    setServerRefs({});
    try {
      await api.request(request.path, {
        method: 'POST',
        body: request.body,
        idempotencyKey: idempotency.current.key,
        schema: VerificationStatusView,
        screenId: 'P-06',
      });
      await verificationDraft.clear();
      if (mode === 'resubmit') {
        toast(P.sentToast);
        router.replace('/pro/verification');
      } else if (onboarding) {
        trackProStep('verification');
        await saveStep('P-07').catch(() => undefined);
        toast(P.successToast);
        router.push('/onboarding/pro/preview');
        offerPushPrompt('professional', 'verification_submitted');
      } else {
        toast(P.successToast);
        router.replace('/pro/verification');
        offerPushPrompt('professional', 'verification_submitted');
      }
    } catch (err) {
      handleSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmitError(err: unknown) {
    if (err instanceof ApiError) {
      if (err.code === 'UNAUTHENTICATED' || err.code === 'SESSION_EXPIRED') {
        void forget().then(() => router.replace('/sign-in'));
        return;
      }
      if (err.code === 'ROLE_REQUIRED') {
        role.markRefused();
        return;
      }
      if (err.code === 'VERIFICATION_OPEN' || err.code === 'NO_OPEN_CASE') {
        status.refresh();
        return;
      }
      if (err.code === 'MISSING_DOCUMENTS') {
        showMissing(err.details);
        return;
      }
      if (err.code === 'COA_REQUIRED') {
        requirements.refresh();
        return;
      }
      if (err.code === 'FILE_NOT_READY') {
        setProblem({ kind: 'checking' });
        return;
      }
      if (err.code === 'DOCUMENT_NOT_REPLACEABLE') {
        setProblem({ kind: 'accepted' });
        status.refresh();
        return;
      }
      if (err.code === 'VALIDATION_FAILED') {
        const msgs = fieldMessages(err);
        const slots = mode === 'resubmit' ? flaggedDocs.map(slotKey) : formSlots.map((s) => s.slot);
        const byNumber: Record<string, string> = {};
        for (const [i, m] of Object.entries(msgs.numbers)) {
          const slot = slots[Number(i)];
          if (!slot) continue;
          byNumber[slot] = m;
          // An Aadhaar-shaped number is cleared, and the server deleted its photos (D-P7-04).
          if (m === C.numberAadhaar) {
            setNumbers((n) => ({ ...n, [slot]: '' }));
            uploads.clearSlot(slot);
          }
        }
        setServerNumbers(byNumber);
        setServerRefs(msgs.refs);
        if (Object.keys(byNumber).length || Object.keys(msgs.refs).length) return;
      }
      const p = saveProblem(err);
      if (p.kind === 'rate') {
        rate.start(p.minutes);
        setProblem({ kind: 'rate', minutes: p.minutes });
        return;
      }
    }
    // A connection failure or a server fault: nothing was submitted; files and typing stay.
    setProblem({ kind: 'failed' });
    scroll.current?.scrollTo({ y: 0, animated: false });
  }

  // ---- Leaving -------------------------------------------------------------------------------

  function finishLater() {
    if (uploads.moving > 0) {
      pendingLeave.current = leaveForLater;
      setLeaving(true);
      return;
    }
    leaveForLater();
  }
  async function continueToPreview() {
    await saveStep('P-07').catch(() => undefined);
    router.push('/onboarding/pro/preview');
  }
  function leaveForLater() {
    if (owner && mode === 'form') void verificationDraft.save(owner, readyDraft);
    if (onboarding) router.push('/onboarding/pro/preview');
    else if (router.canGoBack()) router.back();
    else router.replace('/home');
  }

  // ---- Render --------------------------------------------------------------------------------

  const roleMismatch =
    role.mismatch || status.errorCode === 'ROLE_REQUIRED' || status.errorCode === 'ROLE_NOT_HELD';
  const loadError = !roleMismatch && (requirements.error || (status.error && !view));
  const loading = !roleMismatch && !loadError && (!req || !view);
  const progress = onboarding ? { step: 6, label: 'Verification' } : undefined;
  const appBarTitle = onboarding ? undefined : 'Verification';
  const lock = submitting || offline;

  const header = (short = false) => (
    <View style={styles.head}>
      <Text variant="title1" accessibilityRole="header">
        {mode === 'resubmit' || mode === 'nothing' ? P.resubmitTitle : P.title}
      </Text>
      <Text variant="body" tone="secondary">
        {mode === 'resubmit' || mode === 'nothing'
          ? P.resubmitHelper
          : short
            ? P.helperShort
            : P.helper}
      </Text>
    </View>
  );
  const privacy = (
    <Banner tone="info" icon={Lock} title={C.privacyTitle} message={C.privacyMessage} />
  );

  const topBanner = (() => {
    if (!problem) return null;
    switch (problem.kind) {
      case 'failed':
        return <Banner tone="danger" urgent title={P.submitFailed} />;
      case 'rate':
        return <Banner tone="warning" urgent title={P.rateLimited(problem.minutes)} />;
      case 'checking':
        return <Banner tone="warning" urgent title={P.fileChecking} />;
      case 'accepted':
        return <Banner tone="warning" urgent title={P.alreadyAccepted} />;
      case 'missing':
        return (
          <Banner
            tone="danger"
            urgent
            title={P.missingTitle(problem.names)}
            action={
              problem.firstProject ? (
                <LinkAction
                  label={P.firstProject}
                  onPress={() =>
                    router.push(onboarding ? '/onboarding/pro/portfolio' : '/portfolio')
                  }
                />
              ) : undefined
            }
          />
        );
    }
  })();

  const footer = keyboard ? undefined : loading || loadError || roleMismatch ? (
    mode === 'read_only' || mode === 'nothing' ? undefined : (
      <StepAction label={P.submit} disabled onPress={() => undefined} />
    )
  ) : mode === 'read_only' || mode === 'nothing' ? (
    // Onboarding with a case already open or decided (submitted from the pushed P-06, or
    // verified before P-07 was reached): nothing to send, so Continue moves on to P-07 (D-P7-126).
    onboarding ? (
      <StepAction label={P.continue} onPress={() => void continueToPreview()} />
    ) : undefined
  ) : (
    <>
      {problem?.kind === 'missing' ? (
        <Text variant="caption" tone="tertiary">
          {P.missingCount(problem.names.length)}
        </Text>
      ) : null}
      <StepAction
        label={
          problem?.kind === 'failed' ? P.tryAgain : mode === 'resubmit' ? P.sendForReview : P.submit
        }
        loading={submitting}
        loadingLabel={P.submitting}
        disabled={blocked}
        reason={problem?.kind === 'missing' ? null : (reason ?? undefined)}
        onPress={() => void submit()}
      >
        {mode === 'form' ? (
          <>
            <Button
              label={P.finishLater}
              variant="tertiary"
              size="md"
              disabled={submitting}
              onPress={finishLater}
            />
            <Text variant="caption" tone="tertiary" style={styles.center}>
              {P.draftCaption}
            </Text>
          </>
        ) : null}
      </StepAction>
    </>
  );

  // One slot of the form, or one flagged document in resubmit mode.
  const renderSlot = (slot: string, opts: { flagged?: CaseDoc } = {}) => {
    const rs = reqSlotFor(slot);
    const name = opts.flagged
      ? itemName(kindFor(slot) ?? opts.flagged.doc_type)
      : slotCopy(slot).name;
    const copy = slotCopy(opts.flagged?.slot ?? slot);
    const kind = kindFor(slot);
    const photos: DocPhoto[] = uploads.photos(slot);
    const pillState = slotPillFor(photos);
    const pill: PillSpec =
      opts.flagged && photos.length === 0
        ? slotPill(opts.flagged.status === 'rejected' ? 'not_accepted' : 'needs_new_copy')
        : slotPill(pillState.key, pillState.percent);
    const kinds = rs?.documents.map((d) => d.doc_type) ?? [];
    const rule = numberRule(rs, kind);
    const missing =
      problem?.kind === 'missing' && problem.slots.includes(opts.flagged?.slot ?? slot);
    return (
      <DocumentSlot
        key={slot}
        name={name}
        why={opts.flagged ? undefined : copy.why}
        pill={pill}
        missing={missing}
      >
        {opts.flagged ? (
          <>
            <Text variant="small" tone="secondary">
              {ownerReasonText(opts.flagged.reason_code, null)}
            </Text>
            {opts.flagged.note && opts.flagged.reason_code !== 'other' ? (
              <TatvaNote note={opts.flagged.note} />
            ) : null}
          </>
        ) : null}
        {!opts.flagged && kinds.length > 1 ? (
          <DocumentKindRadios
            kinds={kinds}
            value={kind}
            disabled={lock}
            onChange={(next) => {
              if (next === kind) return;
              if (kind && (photos.length > 0 || (numbers[slot] ?? '').trim())) {
                setKindChange({ slot, from: kind, to: next });
                return;
              }
              setKinds((k) => ({ ...k, [slot]: next }));
            }}
          />
        ) : null}
        {photos.length > 0 && kind ? (
          <DocumentPhotos
            docType={kind}
            photos={photos}
            maxPhotos={req?.max_photos_per_document ?? 1}
            disabled={lock}
            onAddAnother={() => setSheet({ kind: 'source', slot, index: photos.length })}
            onCancel={(i) => uploads.cancel(slot, i)}
            onRetry={(i) => uploads.retry(slot, i)}
            onRemove={(i) => setRemoving({ slot, index: i })}
            onReplace={(i) => setSheet({ kind: 'source', slot, index: i })}
            onUploadAnother={(i) => setSheet({ kind: 'source', slot, index: i })}
            onOpen={(i) => {
              const p = photos[i];
              if (!p) return;
              setOwnView({
                title: name,
                photo: p.previewUri ? { uri: p.previewUri } : { fileId: p.fileId ?? '' },
              });
            }}
          />
        ) : (
          <View style={styles.start}>
            <SlotUploadButton
              label={opts.flagged ? P.uploadAgain : C.upload}
              disabled={!kind || lock}
              onPress={() => setSheet({ kind: 'source', slot, index: 0 })}
            />
          </View>
        )}
        {!kind && photos.length === 0 ? (
          <Text variant="caption" tone="tertiary">
            {C.chooseFirst}
          </Text>
        ) : null}
        {cameraDenied[slot] ? (
          <CameraOffNotice
            disabled={lock}
            onChoosePhotos={() => void openLibrary(slot, photos.length > 0 ? photos.length : 0)}
          />
        ) : null}
        {refused[slot] ? <SlotMessage text={C.fileRefused} error /> : null}
        {expired.has(slot) && photos.length === 0 ? <SlotMessage text={C.uploadExpired} /> : null}
        {rule ? (
          <IdNumberField
            rule={rule}
            value={numbers[slot] ?? ''}
            disabled={lock}
            error={serverNumbers[slot]}
            onChangeText={(v) => {
              setNumbers((n) => ({ ...n, [slot]: v }));
              if (serverNumbers[slot]) setServerNumbers((s) => ({ ...s, [slot]: '' }));
            }}
          />
        ) : null}
        {(opts.flagged?.slot ?? slot) === 'photo_id' && photos.length === 0 && !opts.flagged ? (
          <AadhaarCaption />
        ) : null}
      </DocumentSlot>
    );
  };

  const renderRefs = (indexes: number[], reasons: (string | undefined)[] = []) =>
    indexes.map((n, i) => (
      <ReferenceFields
        key={n}
        index={n + 1}
        value={refs[i] ?? EMPTY_REFERENCE}
        disabled={submitting}
        errors={refErrors[i]}
        reason={reasons[i]}
        missing={problem?.kind === 'missing' && problem.refs.includes(i)}
        onChange={(next) => {
          setRefs((all) => all.map((r, j) => (j === i ? next : r)));
          if (serverRefs[i]) setServerRefs((s) => ({ ...s, [i]: '' }));
        }}
        onBlurField={(f) => setTouched((t) => new Set(t).add(`${i}:${f}`))}
      />
    ));

  let body: ReactNode;
  if (roleMismatch) {
    body = (
      <RoleSwitchCard
        switching={role.switching}
        error={role.error}
        onSwitch={() =>
          void role.switchToProfessional().then((ok) => {
            if (!ok) return;
            status.reload();
            requirements.reload();
          })
        }
      />
    );
  } else if (loadError) {
    body = (
      <>
        {header()}
        {privacy}
        <ErrorState
          title={P.loadFailedTitle}
          message={P.loadFailedBody}
          onRetry={() => {
            requirements.reload();
            status.reload();
          }}
        />
      </>
    );
  } else if (loading) {
    body = (
      <>
        {header()}
        {privacy}
        <Bones label={P.loadingLabel}>
          <Bone height={space[80] + space[48]} />
          <Bone height={space[80] + space[48]} />
        </Bones>
        <Text variant="small" tone="tertiary">
          {P.loadingLine}
        </Text>
      </>
    );
  } else if (mode === 'read_only' && current) {
    body = (
      <>
        {header(true)}
        <Banner
          tone="info"
          title={P.inReviewBanner}
          action={
            <View style={styles.start}>
              <Button
                label={P.viewStatus}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={() => router.push('/pro/verification')}
              />
            </View>
          }
        />
        <Section title={P.documents}>
          {current.documents.map((d) => {
            const copy = slotCopy(d.slot);
            const sent: UploadRowState[] = Array.from({ length: d.has_back ? 2 : 1 }, () => ({
              phase: 'sent',
              progress: 0,
              fileId: null,
              previewUri: null,
              size: null,
              message: `Sent ${formatDay(d.replaced_at ?? current.submitted_at)}`,
            }));
            const rule = numberRule(reqSlot(d.slot), d.doc_type);
            return (
              <DocumentSlot key={d.id} name={copy.name} why={copy.why} pill={slotPill('in_review')}>
                <DocumentPhotos
                  docType={d.doc_type}
                  photos={sent}
                  maxPhotos={0}
                  disabled
                  onAddAnother={() => undefined}
                  onCancel={() => undefined}
                  onRetry={() => undefined}
                  onRemove={() => undefined}
                  onReplace={() => undefined}
                  onUploadAnother={() => undefined}
                />
                {rule ? (
                  <IdNumberField rule={rule} value="" saved onChangeText={() => undefined} />
                ) : null}
              </DocumentSlot>
            );
          })}
        </Section>
      </>
    );
  } else if (mode === 'nothing') {
    body = (
      <>
        {header()}
        <Banner
          tone="neutral"
          title={P.nothingToResubmit}
          action={
            <View style={styles.start}>
              <Button
                label={P.viewStatus}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={() => router.push('/pro/verification')}
              />
            </View>
          }
        />
        {current?.documents.length ? (
          <Section title={P.documents}>
            {current.documents.map((d) => (
              <DocumentSlot
                key={d.id}
                name={itemName(d.doc_type)}
                pill={slotPill(
                  d.status === 'accepted'
                    ? 'accepted'
                    : d.status === 'needs_more'
                      ? 'needs_new_copy'
                      : d.status === 'rejected'
                        ? 'not_accepted'
                        : 'in_review',
                )}
                locked
              />
            ))}
          </Section>
        ) : null}
      </>
    );
  } else if (mode === 'resubmit') {
    const refReason = (r: CaseRef) =>
      ownerReasonText(
        r.status === 'not_confirmed' ? 'reference_negative' : 'reference_unreachable',
        null,
      );
    body = (
      <>
        {header()}
        {topBanner}
        <Section title={P.documents}>
          {flaggedDocs.map((d) => renderSlot(slotKey(d), { flagged: d }))}
          {acceptedDocs.map((d) => (
            <DocumentSlot
              key={d.id}
              name={itemName(d.doc_type)}
              pill={slotPill('accepted')}
              locked
            />
          ))}
        </Section>
        {current && current.references.length ? (
          <Section title={P.references}>
            {keptRefs.map((r) => (
              <DocumentSlot
                key={r.index}
                name={`Reference ${r.index + 1}`}
                pill={slotPill('accepted')}
                locked
              />
            ))}
            {renderRefs(
              flaggedRefs.map((r) => r.index),
              flaggedRefs.map(refReason),
            )}
          </Section>
        ) : null}
      </>
    );
  } else {
    body = (
      <>
        {header()}
        {topBanner}
        {privacy}
        <Section title={P.documents}>{formSlots.map((s) => renderSlot(s.slot))}</Section>
        {refCount > 0 ? (
          <Section title={P.references}>
            <Text variant="small" tone="secondary">
              {C.referenceNote}
            </Text>
            {renderRefs(refs.map((_, i) => i))}
          </Section>
        ) : null}
        {req?.coa.required_for_me ? (
          req.coa.number_on_profile ? (
            <Row justify="space-between" align="center" style={styles.coa}>
              <View style={styles.flex}>
                <Text variant="label">{P.coaLabel}</Text>
                <Text variant="small" tone="secondary">
                  {P.coaAdded}
                </Text>
              </View>
              <LinkAction
                label={P.coaEdit}
                accessibilityLabel={`Edit ${P.coaLabel}`}
                disabled={lock}
                onPress={() => router.push('/pro/profile')}
              />
            </Row>
          ) : (
            <View style={styles.coaMissing}>
              <FieldMessage message={P.coaMissingTitle} />
              <Text variant="small" tone="secondary">
                {P.coaMissingBody}
              </Text>
              <LinkAction
                label={P.coaMissingAction}
                disabled={lock}
                onPress={() => router.push('/pro/profile')}
              />
            </View>
          )
        ) : null}
      </>
    );
  }

  const sheetSlot = sheet ? reqSlotFor(sheet.slot) : undefined;
  const sheetShort = sheet
    ? slotCopy(
        sheet.slot.startsWith('doc:')
          ? (flaggedDocs.find((d) => slotKey(d) === sheet.slot)?.slot ?? '')
          : sheet.slot,
      ).short
    : '';
  const sheetPhotoId =
    !!sheet && (sheetSlot?.slot === 'photo_id' || kindFor(sheet.slot) === 'gov_photo_id');
  const removingShort = removing
    ? slotCopy(
        removing.slot.startsWith('doc:')
          ? (flaggedDocs.find((d) => slotKey(d) === removing.slot)?.slot ?? '')
          : removing.slot,
      ).short
    : '';

  return (
    <ProScreen
      progress={progress}
      appBarTitle={appBarTitle}
      scrollRef={scroll}
      banner={
        lastRejection && mode === 'form' ? (
          <Banner
            global
            tone="neutral"
            title={P.lastRejected(
              reasonClause(ownerReasonText(lastRejection.code, lastRejection.note)),
            )}
          />
        ) : undefined
      }
      footer={footer}
    >
      {body}

      <DocumentSourceSheet
        visible={sheet?.kind === 'source'}
        short={sheetShort}
        onClose={() => setSheet(null)}
        onCamera={() => sheet && takePhoto(sheet.slot, sheet.index)}
        onLibrary={() => sheet && void openLibrary(sheet.slot, sheet.index)}
      />
      <DocumentGuidanceSheet
        visible={sheet?.kind === 'guide'}
        photoId={sheetPhotoId}
        onClose={() => setSheet(null)}
        onOpenCamera={() => sheet && void openCamera(sheet.slot, sheet.index)}
        onLibrary={() => sheet && void openLibrary(sheet.slot, sheet.index)}
      />
      <DocumentReviewSheet
        visible={sheet?.kind === 'review'}
        uri={sheet?.picked?.uri ?? null}
        onClose={() => setSheet(null)}
        onUse={() => {
          if (sheet?.picked) addPhoto(sheet.slot, sheet.index, sheet.picked);
          setSheet(null);
        }}
        onRetake={() => sheet && void openCamera(sheet.slot, sheet.index)}
      />
      <OwnDocumentView
        visible={ownView !== null}
        title={ownView?.title ?? ''}
        photo={ownView?.photo ?? null}
        onClose={() => setOwnView(null)}
      />

      <Dialog
        visible={removing !== null}
        title={P.removeTitle}
        body={P.removeBody(removingShort)}
        confirmLabel={P.removeConfirm}
        destructive
        onConfirm={() => {
          if (removing) void uploads.remove(removing.slot, removing.index);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
      <Dialog
        visible={kindChange !== null}
        title={kindChange ? P.kindTitle(DOC_LABEL[kindChange.from]) : ''}
        body={kindChange ? P.kindBody(DOC_LABEL[kindChange.to], DOC_LABEL[kindChange.from]) : ''}
        confirmLabel={P.kindConfirm}
        cancelLabel={kindChange ? P.kindKeep(DOC_LABEL[kindChange.from]) : 'Cancel'}
        onConfirm={() => {
          if (kindChange) {
            uploads.clearSlot(kindChange.slot);
            setNumbers((n) => ({ ...n, [kindChange.slot]: '' }));
            setKinds((k) => ({ ...k, [kindChange.slot]: kindChange.to }));
          }
          setKindChange(null);
        }}
        onCancel={() => setKindChange(null)}
      />
      <Dialog
        visible={leaving}
        title={P.leaveTitle}
        body={P.leaveBody(Math.max(1, uploads.moving))}
        confirmLabel={P.leaveStay}
        cancelLabel={P.leaveGo}
        onConfirm={() => {
          setLeaving(false);
          pendingLeave.current = null;
        }}
        onCancel={() => {
          setLeaving(false);
          movingRef.current = 0;
          const go = pendingLeave.current;
          pendingLeave.current = null;
          go?.();
        }}
      />
    </ProScreen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[8] },
  section: { gap: space[16] },
  start: { alignSelf: 'flex-start' },
  center: { textAlign: 'center' },
  flex: { flex: 1 },
  coa: { gap: space[12], minHeight: size.row },
  coaMissing: { gap: space[4] },
});
