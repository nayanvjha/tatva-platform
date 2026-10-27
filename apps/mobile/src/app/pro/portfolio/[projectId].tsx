import {
  LocalityList,
  PORTFOLIO_LIMITS,
  RoomType,
  type CannotPublishReason,
  type ImageCrop,
  type Locality,
  type PortfolioImage,
  type PortfolioProjectDetail,
  type UpdatePortfolioProject,
} from '@tatva/contracts';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Captions,
  CircleAlert,
  Crop,
  Ellipsis,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Linking, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Choice';
import {
  Avatar,
  FilterChip,
  ListRow,
  STATUS,
  StatusPill,
  Tabs,
  Tag,
  VerifiedBadge,
} from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { CroppedImage, ImageGrid } from '@/components/ImageGrid';
import { ImageViewer, type ViewerImage } from '@/components/ImageViewer';
import { Row, Stack } from '@/components/Layout';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { CropSheet } from '@/components/pro/CropSheet';
import { Bone, Bones, LinkAction } from '@/components/pro/parts';
import { PhotoAccessNotice, PhotoSourceSheet } from '@/components/pro/PhotoSource';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { ProgressSteps } from '@/components/ProgressSteps';
import { IdeasTagging } from '@/components/ideas/IdeasTagging';
import { Select } from '@/components/Select';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { supportMailto, websiteUrl } from '@/lib/links';
import {
  CANNOT_PUBLISH_COPY,
  CANNOT_PUBLISH_FIX,
  cachedProjects,
  cannotPublishReasons,
  notUploadedTitle,
  PORTFOLIO_COPY,
  portfolioApi,
  portfolioErrorCopy,
  portfolioFieldErrors,
  RIGHTS_CONFIRMATION,
  ROOM_LABEL,
  useProject,
} from '@/lib/portfolio';
import { photoFromImage, usePortfolioUploads } from '@/lib/portfolio-uploads';
import { useProfessional } from '@/lib/professional';
import { useUnsavedChanges } from '@/lib/unsaved';
import { color, radius, size, space } from '@/theme';

const MAX = PORTFOLIO_LIMITS.images_per_project_max;
const TITLE_MIN = PORTFOLIO_LIMITS.title_min;
const TITLE_MAX = PORTFOLIO_LIMITS.title_max;
const DESCRIPTION_MAX = PORTFOLIO_LIMITS.description_max;
const CAPTION_MAX = PORTFOLIO_LIMITS.caption_max;

export type Step = 1 | 2 | 3 | 4;
export const STEP_NAMES = ['Photos', 'Arrange', 'Details', 'Preview'] as const;
const TAB_KEYS = ['1', '2', '3', '4'] as const;

/** Stages that let a project move past Photos (addendum B1: waiting for review counts). */
const COUNTED = new Set(['checking', 'waiting_for_review', 'ready']);

/** The pro-portfolio P-14 sheet's words (main sheet first; media-upload where it alone draws). */
export const P14_COPY = {
  photosIntro: 'Add photos from this project. Start with your best one; it becomes the cover.',
  addOne: 'Add 1 photo to continue',
  arrangeHelp: 'Tap a photo to set the cover, add a caption, move it, crop it or remove it.',
  arrangeEmpty: 'Add photos first.',
  goToPhotos: 'Go to Photos',
  captionLabel: 'Describe this photo',
  captionHelper: 'Captions help people using screen readers and show under the photo.',
  heldPhoto: 'Our team will check this photo. It stays off your profile until then.',
  heldTitle: 'Held for review',
  heldBody: 'This project is being reviewed by Tatva. You can still edit it or delete it.',
  /** "Reason: {reason category}." waits for P14 categories (P6-N11). */
  removedTitle: 'Removed by Tatva.',
  removedBody: "Tatva hid this project. It can't be published again.",
  previewTitle: 'Preview: this is what homeowners see',
  previewUnverified: "Only you can see this until you're verified.",
  offlinePublish: 'Connect to the internet to publish.',
  offlineSave: 'Connect to the internet to save.',
  paused: 'Publishing is paused on your account. Contact support.',
  notVerifiedToast: "Saved. It will go live when you're verified.",
  heldToast:
    "Held for review. Our team is checking a photo. The rest of the project is saved; we'll notify you.",
  draftSaved: 'Draft saved.',
  lastTitle: 'This is the last photo homeowners can see',
  lastBody: 'Hide the project or save it as a draft to remove it.',
  removeTitle: 'Remove this photo?',
  removeBody: 'It will be deleted from the project.',
  categoryGone: 'Choose a category. The earlier one is no longer on your profile.',
  descriptionLong: `Use ${DESCRIPTION_MAX} characters or fewer.`,
  loadFailed: "We couldn't load this project",
  deleteBody: "It will be removed from your profile and its photos deleted. You can't undo this.",
  deleted: 'Project deleted.',
  hideOnlyTitle: 'Hide your only published project?',
  hideOnlyBody: 'Your profile will have no work to show homeowners.',
  discardTitle: 'Discard your changes?',
} as const;

export const liveToast = (title: string) => `Live. Homeowners can see '${title}' now.`;
export const hiddenToast = (title: string) => `Hidden. Homeowners can't see '${title}' now.`;
export const shownToast = (title: string) => `'${title}' is on your profile.`;
export const movedTo = (position: number, total: number) =>
  `Moved to position ${position} of ${total}`;

/** The step a project opens on: `?step=` when given, Photos for a draft, else Details. */
export function firstStep(p: Pick<PortfolioProjectDetail, 'status'>, param?: unknown): Step {
  const n = typeof param === 'string' ? Number(param) : NaN;
  if (n === 1 || n === 2 || n === 3 || n === 4) return n;
  return p.status === 'draft' ? 1 : 3;
}

/** Why Next is off on Photos and Arrange; null once one photo counts (addendum B1). */
export function photoStepReason(images: PortfolioImage[], inFlight: number): string | null {
  if (images.some((i) => COUNTED.has(i.file_state.stage))) return null;
  if (inFlight > 0) return '1 more photo is still uploading';
  if (images.length > 0) return CANNOT_PUBLISH_COPY.IMAGES_NOT_READY;
  return P14_COPY.addOne;
}

/** The order after moving one photo by one place; null at the ends. */
export function moveOrder(ids: string[], id: string, delta: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next[from] = ids[to]!;
  next[to] = id;
  return next;
}

/* -------------------------------------------------------------------------------------------- */
/* The Details form                                                                               */
/* -------------------------------------------------------------------------------------------- */

export interface DetailsForm {
  title: string;
  category_id: string | null;
  service_ids: string[];
  room_type: RoomType | null;
  locality_id: string | null;
  year: number | null;
  description: string;
  rights: boolean;
}

export function formFrom(p: PortfolioProjectDetail): DetailsForm {
  return {
    title: p.title,
    category_id: p.category_held ? p.category.id : null,
    service_ids: p.services.map((s) => s.id),
    room_type: p.room_type,
    locality_id: p.locality?.id ?? null,
    year: p.year,
    description: p.description ?? '',
    rights: p.rights_confirmed,
  };
}

const sameIds = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

/**
 * What Save would send: the fields that changed and are valid, the inline errors of the ones that
 * are not (they are kept on screen and not sent: "Typing is never blocked; Next still saves the
 * draft"), and how many fields differ from the saved project.
 */
export function formChanges(form: DetailsForm, base: DetailsForm) {
  const body: UpdatePortfolioProject = {};
  const errors: Record<string, string> = {};
  let count = 0;
  const title = form.title.trim();
  if (title !== base.title.trim()) {
    count += 1;
    if (title.length >= TITLE_MIN && title.length <= TITLE_MAX) body.title = title;
    else errors.title = CANNOT_PUBLISH_COPY.TITLE_INVALID;
  }
  if (form.category_id !== base.category_id) {
    count += 1;
    if (form.category_id) body.category_id = form.category_id;
  }
  if (!form.category_id) errors.category_id = P14_COPY.categoryGone;
  if (!sameIds(form.service_ids, base.service_ids)) {
    count += 1;
    body.service_ids = form.service_ids;
  }
  if (form.room_type !== base.room_type) {
    count += 1;
    body.room_type = form.room_type;
  }
  if (form.locality_id !== base.locality_id) {
    count += 1;
    body.locality_id = form.locality_id;
  }
  if (form.year !== base.year) {
    count += 1;
    body.year = form.year;
  }
  const description = form.description.trim();
  if (description !== base.description.trim()) {
    count += 1;
    if (description.length <= DESCRIPTION_MAX) body.description = description || null;
    else errors.description = P14_COPY.descriptionLong;
  }
  if (form.rights !== base.rights) {
    count += 1;
    body.rights_confirmed = form.rights;
  }
  return { body, errors, count };
}

function leaveBody(n: number): string {
  return n === 1
    ? "You changed 1 field. It hasn't been saved."
    : `You changed ${n} fields. They haven't been saved.`;
}

function openSupport() {
  const url = supportMailto('Portfolio project') ?? websiteUrl('/help');
  if (url) void Linking.openURL(url);
}

function backToPortfolio() {
  if (router.canGoBack()) router.back();
  else router.replace('/portfolio');
}

const byOrder = (a: PortfolioImage, b: PortfolioImage) =>
  a.sort_order - b.sort_order || a.id.localeCompare(b.id);

const YEAR_NOW = new Date().getFullYear();
const YEARS = Array.from({ length: YEAR_NOW - PORTFOLIO_LIMITS.year_min + 1 }, (_, i) => {
  const y = String(YEAR_NOW - i);
  return { value: y, label: y };
});
const ROOMS = RoomType.options.map((r) => ({ value: r, label: ROOM_LABEL[r] }));

type Leave = { kind: 'uploads' | 'changes'; go: () => void } | null;

/**
 * P-14 Portfolio project editor (pro-portfolio sheet, media-upload P-14 frames): one project in
 * four steps, Photos, Arrange, Details and Preview, each also a tab. Publish exists only on step
 * 4; a published, hidden or held project saves with "Save changes". Every finished photo is
 * already attached; Next and Save draft save the Details fields first, and publishing sends the
 * status on its own because a refused publish undoes the whole request (D-P6-84). Removed by
 * Tatva is read only. Opened from P-13 and from the NTF-14 and NTF-33 deep link.
 */
export default function ProjectEditor() {
  const params = useLocalSearchParams<{ projectId?: string; step?: string }>();
  const id = typeof params.projectId === 'string' && params.projectId ? params.projectId : null;
  const toast = useToast();
  const offline = useOffline();
  const { forget } = useAuth();
  const navigation = useNavigation();
  const { pro } = useProfessional();
  const { project, setProject, loading, notFound, error, reload, refresh, mergeImage, dropImage } =
    useProject(id);

  const images = project?.images ?? [];
  const onAttached = useCallback((image: PortfolioImage) => mergeImage(image), [mergeImage]);
  const up = usePortfolioUploads({
    projectId: id,
    images,
    onAttached,
    onBlockedRemoved: dropImage,
  });

  // The step and the form are set once, in the first render that has the project.
  const [step, setStep] = useState<Step | null>(null);
  const [form, setForm] = useState<DetailsForm | null>(null);
  const [base, setBase] = useState<DetailsForm | null>(null);
  if (project && step === null) setStep(firstStep(project, params.step));
  if (project && form === null) {
    const f = formFrom(project);
    setForm(f);
    setBase(f);
  }
  const current: Step = step ?? 1;

  const [errors, setErrors] = useState<Record<string, string>>({});
  const changes = form && base ? formChanges(form, base) : null;
  const dirty = changes?.count ?? 0;
  useUnsavedChanges(dirty > 0, leaveBody(dirty));

  // Leaving with transfers running, or with changes not saved, asks first.
  const busyRef = useRef(false);
  const dirtyRef = useRef(0);
  const allowLeave = useRef(false);
  useEffect(() => {
    busyRef.current = up.busy;
    dirtyRef.current = dirty;
  }, [up.busy, dirty]);
  const [leave, setLeave] = useState<Leave>(null);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (allowLeave.current) return;
        const kind = busyRef.current ? 'uploads' : dirtyRef.current > 0 ? 'changes' : null;
        if (!kind) return;
        e.preventDefault();
        setLeave({ kind, go: () => navigation.dispatch(e.data.action) });
      }),
    [navigation],
  );
  const leaveNow = (go: () => void) => {
    allowLeave.current = true;
    go();
  };

  // Camera notice: back from Settings with access granted, the notice goes.
  const [cameraDenied, setCameraDenied] = useState(false);
  const [libraryOff, setLibraryOff] = useState(false);
  useEffect(() => {
    if (!cameraDenied) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' || !ImagePicker.getCameraPermissionsAsync) return;
      void ImagePicker.getCameraPermissionsAsync()
        .then((p) => p.granted && setCameraDenied(false))
        .catch(() => undefined);
    });
    return () => sub.remove();
  }, [cameraDenied]);

  // Localities for Details (active Gurugram localities), read when Details first opens.
  const [localities, setLocalities] = useState<Locality[] | null>(null);
  const [localityError, setLocalityError] = useState(false);
  const [localityAttempt, setLocalityAttempt] = useState(0);
  const needLocalities = current >= 3;
  useEffect(() => {
    if (!needLocalities || localities) return;
    let active = true;
    api
      .request('/locations', { schema: LocalityList })
      .then((r) => {
        if (active) {
          setLocalities(r.data);
          setLocalityError(false);
        }
      })
      .catch(() => {
        if (active) setLocalityError(true);
      });
    return () => {
      active = false;
    };
  }, [needLocalities, localities, localityAttempt]);

  const [source, setSource] = useState(false);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [captionFor, setCaptionFor] = useState<{ id: string; text: string } | null>(null);
  const [cropFor, setCropFor] = useState<string | null>(null);
  const [photoSaving, setPhotoSaving] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; submitting: boolean } | null>(null);
  const [lastPhoto, setLastPhoto] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [deleting, setDeleting] = useState<{ submitting: boolean; failed: boolean } | null>(null);
  const [hideOnly, setHideOnly] = useState(false);
  const [blocked, setBlocked] = useState<CannotPublishReason[] | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishFailed, setPublishFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<number | null>(null);

  /** Session expiry signs in again; field errors stay inline; anything else is a Toast. */
  async function failed(err: unknown): Promise<void> {
    if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') {
      allowLeave.current = true;
      await forget();
      router.replace('/sign-in');
      return;
    }
    const fields = portfolioFieldErrors(err);
    if (Object.keys(fields).length) {
      setErrors((e) => ({ ...e, ...fields }));
      setStep(3);
      return;
    }
    toast(portfolioErrorCopy(err));
  }

  /** Saves the changed, valid Details fields. Throws what the server answered. */
  async function saveFields(): Promise<PortfolioProjectDetail | null> {
    if (!id || !form || !base || !changes) return null;
    setErrors(changes.errors);
    if (Object.keys(changes.body).length === 0) return null;
    const d = await portfolioApi.update(id, changes.body);
    setProject(d);
    // The saved values become the base; an unsent invalid field stays as typed.
    const saved = formFrom(d);
    setBase(saved);
    setForm((f) =>
      f
        ? {
            ...saved,
            title: changes.errors.title ? f.title : saved.title,
            description: changes.errors.description ? f.description : saved.description,
            category_id: f.category_id ?? saved.category_id,
          }
        : saved,
    );
    return d;
  }

  async function next() {
    if (current === 3 && !offline && dirty > 0) {
      setSaving(true);
      try {
        await saveFields();
      } catch (err) {
        setSaving(false);
        await failed(err);
        return;
      }
      setSaving(false);
    }
    setStep((s) => (s && s < 4 ? ((s + 1) as Step) : s));
  }

  /** "Save draft" and "Save changes": save, then back to P-13 (Draft saved toast for a draft). */
  async function saveAndLeave() {
    if (!project) return;
    setSaving(true);
    try {
      await saveFields();
    } catch (err) {
      setSaving(false);
      await failed(err);
      return;
    }
    setSaving(false);
    if (changes && Object.keys(changes.errors).length) {
      setStep(3);
      return;
    }
    if (project.status === 'draft') toast(P14_COPY.draftSaved);
    leaveNow(backToPortfolio);
  }

  /** Publish (draft) and Show on profile (hidden): fields first, then the status alone. */
  async function publish() {
    if (!id || !project) return;
    const showing = project.status === 'hidden';
    setPublishing(true);
    setPublishFailed(false);
    try {
      await saveFields();
    } catch (err) {
      setPublishing(false);
      await failed(err);
      return;
    }
    try {
      const d = await portfolioApi.update(id, { status: 'published' });
      setProject(d);
      const held =
        d.status === 'held_for_review' || d.images.some((i) => i.file_state.stage === 'held');
      toast(
        held
          ? P14_COPY.heldToast
          : showing
            ? shownToast(d.title)
            : d.public
              ? liveToast(d.title)
              : P14_COPY.notVerifiedToast,
      );
      leaveNow(backToPortfolio);
    } catch (err) {
      const reasons = cannotPublishReasons(err);
      if (reasons) setBlocked(reasons);
      else if (
        err instanceof ApiError &&
        ['UNAUTHENTICATED', 'PUBLISHING_SUSPENDED', 'PROJECT_HELD', 'INVALID_STATE'].includes(
          err.code,
        )
      ) {
        await failed(err);
        if (err.code !== 'UNAUTHENTICATED') refresh();
      } else setPublishFailed(true);
    } finally {
      setPublishing(false);
    }
  }

  async function hide() {
    if (!id || !project) return;
    setHideOnly(false);
    try {
      setProject(await portfolioApi.update(id, { status: 'hidden' }));
      toast(hiddenToast(project.title));
    } catch (err) {
      await failed(err);
    }
  }

  function askHide() {
    setMenu(false);
    const published = (cachedProjects() ?? []).filter((p) => p.status === 'published');
    if (published.length === 1 && published[0]?.id === id) setHideOnly(true);
    else void hide();
  }

  async function removeProject() {
    if (!id) return;
    setDeleting({ submitting: true, failed: false });
    try {
      await portfolioApi.remove(id);
      setDeleting(null);
      toast(P14_COPY.deleted);
      leaveNow(backToPortfolio);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') {
        setDeleting(null);
        await failed(err);
        return;
      }
      setDeleting({ submitting: false, failed: true });
    }
  }

  /** The last photo homeowners can see goes only with the project out of view (SRS §13.3). */
  function askRemove(imageId: string) {
    const target = images.find((i) => i.id === imageId);
    const otherReady = images.filter(
      (i) => i.id !== imageId && i.file_state.stage === 'ready',
    ).length;
    if (project?.status === 'published' && target?.file_state.stage === 'ready' && !otherReady)
      setLastPhoto(imageId);
    else setRemoving({ id: imageId, submitting: false });
  }

  async function removePhoto(imageId: string, then?: 'draft' | 'hidden') {
    if (!id) return;
    if (!then) setRemoving({ id: imageId, submitting: true });
    setLastPhoto(null);
    try {
      await portfolioApi.removeImage(id, imageId, then);
      dropImage(imageId);
      up.forgetImage(imageId);
      setRemoving(null);
      if (then) refresh();
    } catch (err) {
      setRemoving(null);
      if (cannotPublishReasons(err)?.includes('IMAGES_NOT_READY')) setLastPhoto(imageId);
      else await failed(err);
    }
  }

  async function setCover(imageId: string) {
    setActionsFor(null);
    if (!id) return;
    try {
      setProject(await portfolioApi.update(id, { cover_image_id: imageId }));
    } catch (err) {
      await failed(err);
    }
  }

  async function move(imageId: string, delta: -1 | 1) {
    setActionsFor(null);
    if (!id || !project) return;
    const ordered = [...images].sort(byOrder);
    const ids = moveOrder(
      ordered.map((i) => i.id),
      imageId,
      delta,
    );
    if (!ids) return;
    setProject({
      ...project,
      images: ids.map((iid, k) => ({ ...ordered.find((i) => i.id === iid)!, sort_order: k + 1 })),
    });
    AccessibilityInfo.announceForAccessibility(movedTo(ids.indexOf(imageId) + 1, ids.length));
    try {
      await portfolioApi.orderImages(id, ids);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') return failed(err);
      // The grid goes back to the saved order and the Toast explains.
      toast(PORTFOLIO_COPY.orderFailed);
      refresh();
    }
  }

  async function saveCaption() {
    if (!id || !captionFor) return;
    setPhotoSaving(true);
    try {
      const text = captionFor.text.trim();
      const [img] = await portfolioApi.updateImage(id, captionFor.id, { caption: text || null });
      if (img) mergeImage(img);
      setCaptionFor(null);
    } catch (err) {
      await failed(err);
    } finally {
      setPhotoSaving(false);
    }
  }

  async function saveCrop(crop: ImageCrop) {
    if (!id || !cropFor) return;
    setPhotoSaving(true);
    try {
      const [img] = await portfolioApi.updateImage(id, cropFor, { crop });
      if (img) mergeImage(img);
      setCropFor(null);
    } catch (err) {
      await failed(err);
    } finally {
      setPhotoSaving(false);
    }
  }

  // The picker and the camera open over the source sheet, which closes once they return: iOS
  // refuses to present them while the sheet's modal is still sliding away (found on the
  // simulator in phase 1.8, D-P6-112).
  async function chooseFromLibrary() {
    try {
      await up.chooseFromLibrary();
      setLibraryOff(false);
    } catch {
      setLibraryOff(true);
    } finally {
      setSource(false);
    }
  }
  async function takePhoto() {
    try {
      setCameraDenied((await up.takePhoto()) === 'denied');
    } catch {
      setCameraDenied(true);
    } finally {
      setSource(false);
    }
  }

  /* ------------------------------------------------------------------------------------------ */
  /* Frames that are not the four steps                                                          */
  /* ------------------------------------------------------------------------------------------ */

  if (notFound || !id) {
    return (
      <ProScreen appBarTitle="">
        <ErrorState
          variant="not-available"
          title={PORTFOLIO_COPY.notAvailableTitle}
          message={PORTFOLIO_COPY.notAvailableBody}
          action={
            <Button
              label="Back to portfolio"
              variant="secondary"
              size="md"
              fullWidth={false}
              onPress={() => router.replace('/portfolio')}
            />
          }
        />
      </ProScreen>
    );
  }

  if (error && !project) {
    return (
      <ProScreen appBarTitle="">
        <ErrorState title={P14_COPY.loadFailed} message="Try again." onRetry={reload} />
      </ProScreen>
    );
  }

  const tabs = (
    <View style={styles.steps}>
      <ProgressSteps step={current} total={4} label={STEP_NAMES[current - 1]} />
      <Tabs
        tabs={TAB_KEYS.map((k, i) => ({ key: k, label: STEP_NAMES[i]! }))}
        value={String(current) as (typeof TAB_KEYS)[number]}
        onChange={(k) => setStep(Number(k) as Step)}
      />
    </View>
  );

  if (loading || !project || !form) {
    return (
      <ProScreen
        appBarTitle=""
        belowBar={tabs}
        footer={
          <StepAction label="Next" disabled onPress={() => undefined}>
            <Button label="Save draft" variant="tertiary" size="md" disabled onPress={() => {}} />
          </StepAction>
        }
      >
        <Bones label="Loading the project">
          <Bone width={90} height={space[16] + space[2]} />
        </Bones>
        <ImageGrid title="" photos={[]} loading />
      </ProScreen>
    );
  }

  const removed = project.moderation_hidden;
  const status = removed ? 'removed' : project.status;
  const pillKey = STATUS[`portfolio.${status}`]!;
  const pill = (
    <View style={styles.pill}>
      <StatusPill tone={pillKey.tone} icon={pillKey.icon} label={pillKey.label} />
    </View>
  );
  const title = project.title;
  const ordered = [...images].sort(byOrder);
  const position = (imageId: string | null) =>
    imageId ? ordered.findIndex((i) => i.id === imageId) + 1 : 0;

  if (removed) {
    const photos = ordered.flatMap((i) => {
      const p = photoFromImage(i);
      return p ? [p] : [];
    });
    return (
      <ProScreen
        appBarTitle={title}
        trailing={pill}
        footer={
          <Button
            label="Delete project"
            variant="destructive"
            size="md"
            disabled={offline}
            onPress={() => setDeleting({ submitting: false, failed: false })}
          />
        }
      >
        <Banner
          tone="danger"
          title={P14_COPY.removedTitle}
          message={P14_COPY.removedBody}
          action={<LinkAction label="Contact support" onPress={openSupport} />}
        />
        <Head title="Photos" right={photoCount(images.length)} />
        <ImageGrid title={title} photos={photos} />
        <TextField label="Project name" value={project.title} readOnly />
        {project.locality ? (
          <TextField label="Locality" optional value={project.locality.name} readOnly />
        ) : null}
        <DeleteDialog
          title={title}
          state={deleting}
          onConfirm={() => void removeProject()}
          onCancel={() => setDeleting(null)}
        />
      </ProScreen>
    );
  }

  /* ------------------------------------------------------------------------------------------ */
  /* The four steps                                                                              */
  /* ------------------------------------------------------------------------------------------ */

  const draft = project.status === 'draft';
  const held = project.status === 'held_for_review';
  const hidden = project.status === 'hidden';
  const paused = !!pro?.publishing_suspended_at;
  const waiting = images.some((i) => i.file_state.stage === 'waiting_for_review');
  const heldPhoto = images.some((i) => i.file_state.stage === 'held');
  const readyImages = ordered.filter((i) => i.file_state.stage === 'ready' && !i.hidden);
  const stepReason = photoStepReason(images, up.inFlight);
  const secondLabel = draft ? 'Save draft' : 'Save changes';

  const addReason =
    up.addBlock === 'offline'
      ? PORTFOLIO_COPY.offlineUpload
      : paused
        ? P14_COPY.paused
        : up.addBlock === 'limit'
          ? PORTFOLIO_COPY.limit
          : null;
  const addOff = !!up.addBlock || paused;

  const second = (
    <Button
      label={secondLabel}
      variant="tertiary"
      size="md"
      disabled={offline || saving || publishing}
      onPress={() => void saveAndLeave()}
    />
  );

  let footer: ReactNode;
  if (current < 4) {
    if (current === 3 && !draft) {
      footer = (
        <StepAction
          label="Save changes"
          loading={saving}
          disabled={offline}
          reason={P14_COPY.offlineSave}
          onPress={() => void saveAndLeave()}
        />
      );
    } else {
      const why = current < 3 ? stepReason : null;
      footer = (
        <StepAction
          label="Next"
          loading={saving}
          disabled={!!why}
          reason={why}
          onPress={() => void next()}
        >
          {second}
        </StepAction>
      );
    }
  } else {
    const links = (
      <View style={styles.links}>
        <LinkAction label="Back to edit" onPress={() => setStep(3)} />
        {draft ? (
          <LinkAction
            label="Save draft"
            disabled={offline || publishing}
            onPress={() => void saveAndLeave()}
          />
        ) : null}
      </View>
    );
    footer =
      draft || hidden ? (
        <StepAction
          label={hidden ? 'Show on profile' : 'Publish'}
          loading={publishing}
          loadingLabel={hidden ? 'Saving' : 'Publishing'}
          disabled={offline}
          reason={P14_COPY.offlinePublish}
          onPress={() => void publish()}
        >
          {links}
        </StepAction>
      ) : (
        <StepAction
          label="Save changes"
          loading={saving}
          disabled={offline}
          reason={P14_COPY.offlineSave}
          onPress={() => void saveAndLeave()}
        >
          {links}
        </StepAction>
      );
  }

  const menuRows: ReactNode[] = [];
  if (project.status === 'published')
    menuRows.push(<ListRow key="hide" icon={EyeOff} title="Hide from profile" onPress={askHide} />);
  if (hidden)
    menuRows.push(
      <ListRow
        key="show"
        icon={Eye}
        title="Show on profile"
        onPress={() => {
          setMenu(false);
          void publish();
        }}
      />,
    );
  menuRows.push(
    <ListRow
      key="delete"
      icon={Trash2}
      title="Delete project"
      destructive
      onPress={() => {
        setMenu(false);
        setDeleting({ submitting: false, failed: false });
      }}
    />,
  );

  const actionImage = images.find((i) => i.id === actionsFor) ?? null;
  const actionPos = position(actionsFor);
  const cropImage = images.find((i) => i.id === cropFor) ?? null;

  let body: ReactNode;
  if (current === 1) {
    body = (
      <>
        {cameraDenied ? (
          <PhotoAccessNotice
            kind="camera"
            otherDisabled={addOff}
            onOther={() => void chooseFromLibrary()}
          />
        ) : null}
        {libraryOff ? (
          <PhotoAccessNotice
            kind="library"
            otherDisabled={addOff}
            onOther={() => void takePhoto()}
          />
        ) : null}
        {up.addBlock === 'rate_limited' && up.rateLimit ? (
          <Banner tone="neutral" title={up.rateLimit.title} message={up.rateLimit.message} />
        ) : null}
        {up.notUploaded > 0 && !offline ? (
          <Banner
            tone="neutral"
            title={notUploadedTitle(up.notUploaded)}
            message={PORTFOLIO_COPY.droppedBody}
            action={
              <View style={styles.start}>
                <Button
                  label={PORTFOLIO_COPY.tryAllAgain}
                  variant="tertiary"
                  size="sm"
                  fullWidth={false}
                  onPress={up.retryAll}
                />
              </View>
            }
          />
        ) : null}
        <Head title="Photos" right={`${images.length} of ${MAX}`} />
        {up.photos.length === 0 ? (
          <Text variant="small" tone="secondary">
            {P14_COPY.photosIntro}
          </Text>
        ) : null}
        <Stack gap={8}>
          <ImageGrid
            title={title}
            photos={up.photos}
            add={{ onPress: () => setSource(true), disabled: addOff, reason: addReason }}
            onCancel={up.cancel}
            onRetry={up.retry}
            onRemove={(key) => {
              if (!up.remove(key)) askRemove(key);
            }}
            onMore={setActionsFor}
          />
          {waiting ? (
            <Text variant="caption" tone="secondary">
              {PORTFOLIO_COPY.waitingForReview}
            </Text>
          ) : null}
          {heldPhoto && !held ? (
            <Text variant="caption" tone="secondary">
              {P14_COPY.heldPhoto}
            </Text>
          ) : null}
          <Text variant="caption" tone="tertiary">
            {PORTFOLIO_COPY.locationRemoved}
          </Text>
        </Stack>
      </>
    );
  } else if (current === 2) {
    const photos = ordered.flatMap((i) => {
      const p = photoFromImage(i);
      return p ? [p] : [];
    });
    body =
      photos.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title={P14_COPY.arrangeEmpty}
          body=""
          action={
            <Button
              label={P14_COPY.goToPhotos}
              variant="secondary"
              size="md"
              fullWidth={false}
              onPress={() => setStep(1)}
            />
          }
        />
      ) : (
        <>
          <Head title="Arrange" right={photoCount(photos.length)} />
          <Text variant="caption" tone="secondary">
            {P14_COPY.arrangeHelp}
          </Text>
          <ImageGrid
            title={title}
            photos={photos}
            morePhases={['ready', 'checking', 'held']}
            onRemove={askRemove}
            onMore={setActionsFor}
          />
        </>
      );
  } else if (current === 3) {
    body = (
      <DetailsStep
        form={form}
        errors={errors}
        project={project}
        categories={pro?.categories ?? [project.category]}
        services={pro?.services ?? project.services.map((s) => ({ ...s, category_id: '' }))}
        localities={localities}
        localityError={localityError}
        onRetryLocalities={() => setLocalityAttempt((a) => a + 1)}
        onChange={(patch) => {
          setForm((f) => (f ? { ...f, ...patch } : f));
          setErrors((e) => {
            const nextErrors = { ...e };
            for (const k of Object.keys(patch)) delete nextErrors[k];
            return nextErrors;
          });
        }}
        onTitleBlur={() => {
          const n = form.title.trim().length;
          if (n > 0 && n < TITLE_MIN)
            setErrors((e) => ({ ...e, title: CANNOT_PUBLISH_COPY.TITLE_INVALID }));
        }}
      />
    );
  } else {
    const locality =
      localities?.find((l) => l.id === form.locality_id)?.name ??
      (project.locality?.id === form.locality_id ? project.locality?.name : null);
    const meta = [form.room_type ? ROOM_LABEL[form.room_type] : null, locality, form.year]
      .filter((x) => x !== null && x !== undefined && x !== '')
      .join(' · ');
    const serviceNames = (pro?.services ?? project.services)
      .filter((s) => form.service_ids.includes(s.id))
      .map((s) => s.name);
    const verified = pro?.verification_status === 'verified';
    const viewerImages: ViewerImage[] = readyImages.flatMap((i, n) =>
      i.display_url
        ? [
            {
              key: i.id,
              uri: i.display_url,
              caption: i.caption,
              alt: i.caption || `${title}, photo ${n + 1} of ${readyImages.length}`,
            },
          ]
        : [],
    );
    const cover = readyImages.find((i) => i.is_cover) ?? readyImages[0];
    const rest = readyImages.filter((i) => i !== cover);
    const shown = cover ? [cover, ...rest] : [];
    body = (
      <>
        {publishFailed ? (
          <Banner
            tone="danger"
            urgent
            title={PORTFOLIO_COPY.publishFailedTitle}
            message={PORTFOLIO_COPY.publishFailedBody}
          />
        ) : null}
        <Banner
          tone="info"
          title={P14_COPY.previewTitle}
          message={verified ? undefined : P14_COPY.previewUnverified}
        />
        {shown.length === 0 ? (
          <Text variant="caption" tone="secondary">
            {PORTFOLIO_COPY.waitingForReview}
          </Text>
        ) : (
          <PreviewPhoto
            image={shown[0]!}
            label={shown[0]!.caption || `${title}, photo 1 of ${shown.length}`}
            onPress={() => setViewer(viewerImages.findIndex((v) => v.key === shown[0]!.id))}
          />
        )}
        <Stack gap={4}>
          <Text variant="title1" accessibilityRole="header">
            {form.title.trim() || title}
          </Text>
          {meta ? (
            <Text variant="small" tone="tertiary">
              {meta}
            </Text>
          ) : null}
        </Stack>
        {pro ? (
          <Row gap={12}>
            <Avatar name={pro.display_name} uri={pro.cover_image_url} size="md" />
            <Stack gap={2}>
              <Text variant="body">{pro.business_name || pro.display_name}</Text>
              {verified ? <VerifiedBadge compact /> : null}
            </Stack>
          </Row>
        ) : null}
        {form.description.trim() ? <Text variant="bodyLg">{form.description.trim()}</Text> : null}
        {serviceNames.length ? (
          <Row gap={8} wrap>
            {serviceNames.map((s) => (
              <Tag key={s} label={s} />
            ))}
          </Row>
        ) : null}
        {shown.slice(1).map((i, n) => (
          <Stack key={i.id} gap={8}>
            <PreviewPhoto
              image={i}
              label={i.caption || `${title}, photo ${n + 2} of ${shown.length}`}
              onPress={() => setViewer(viewerImages.findIndex((v) => v.key === i.id))}
            />
            {i.caption ? (
              <Text variant="small" tone="secondary">
                {i.caption}
              </Text>
            ) : null}
          </Stack>
        ))}
        <ImageViewer
          visible={viewer !== null && viewer >= 0}
          images={viewerImages}
          index={Math.max(0, viewer ?? 0)}
          onClose={() => setViewer(null)}
        />
      </>
    );
  }

  return (
    <ProScreen
      appBarTitle={title}
      trailing={pill}
      appBarActions={[
        { icon: Ellipsis, label: `More actions for ${title}`, onPress: () => setMenu(true) },
      ]}
      belowBar={tabs}
      footer={footer}
    >
      {held ? (
        <Banner tone="warning" title={P14_COPY.heldTitle} message={P14_COPY.heldBody} />
      ) : null}
      {body}

      <PhotoSourceSheet
        visible={source}
        freeSlots={up.freeSlots}
        onClose={() => setSource(false)}
        onLibrary={() => void chooseFromLibrary()}
        onCamera={() => void takePhoto()}
      />

      <BottomSheet
        visible={actionsFor !== null}
        onClose={() => setActionsFor(null)}
        title={`Photo ${actionPos} of ${ordered.length}`}
      >
        {actionImage?.file_state.stage === 'ready' && !actionImage.is_cover ? (
          <ListRow
            icon={ImageIcon}
            title="Set as cover"
            onPress={() => void setCover(actionImage.id)}
          />
        ) : null}
        {actionImage ? (
          <ListRow
            icon={Captions}
            title="Edit caption"
            onPress={() => {
              setActionsFor(null);
              setCaptionFor({ id: actionImage.id, text: actionImage.caption ?? '' });
            }}
          />
        ) : null}
        {actionImage && actionPos > 1 ? (
          <ListRow
            icon={ArrowLeft}
            title="Move earlier"
            onPress={() => void move(actionImage.id, -1)}
          />
        ) : null}
        {actionImage && actionPos < ordered.length ? (
          <ListRow
            icon={ArrowRight}
            title="Move later"
            onPress={() => void move(actionImage.id, 1)}
          />
        ) : null}
        {actionImage?.display_url ? (
          <ListRow
            icon={Crop}
            title="Crop"
            onPress={() => {
              setActionsFor(null);
              setCropFor(actionImage.id);
            }}
          />
        ) : null}
        <ListRow
          icon={Trash2}
          title="Remove"
          destructive
          onPress={() => {
            const target = actionsFor;
            setActionsFor(null);
            if (target) askRemove(target);
          }}
        />
      </BottomSheet>

      <BottomSheet
        visible={captionFor !== null}
        onClose={() => setCaptionFor(null)}
        title={`Caption for photo ${position(captionFor?.id ?? null)}`}
        dismissible={!photoSaving}
        footer={
          <Button
            label="Save caption"
            size="md"
            loading={photoSaving}
            loadingLabel="Saving"
            disabled={offline || (captionFor?.text.length ?? 0) > CAPTION_MAX}
            onPress={() => void saveCaption()}
          />
        }
      >
        <TextField
          label={P14_COPY.captionLabel}
          optional
          multiline
          helper={P14_COPY.captionHelper}
          value={captionFor?.text ?? ''}
          onChangeText={(text) => setCaptionFor((c) => (c ? { ...c, text } : c))}
          maxLength={CAPTION_MAX}
          showCounter
          autoFocus
        />
      </BottomSheet>

      <CropSheet
        visible={cropFor !== null}
        position={position(cropFor)}
        uri={cropImage?.display_url ?? null}
        crop={cropImage?.crop ?? null}
        saving={photoSaving}
        onSave={(c) => void saveCrop(c)}
        onClose={() => setCropFor(null)}
      />

      <BottomSheet visible={menu} onClose={() => setMenu(false)} title={title}>
        {held ? menuRows.slice(-1) : menuRows}
      </BottomSheet>

      <Dialog
        visible={removing !== null}
        title={P14_COPY.removeTitle}
        body={P14_COPY.removeBody}
        confirmLabel="Remove"
        submittingLabel="Removing"
        cancelLabel="Keep"
        destructive
        submitting={!!removing?.submitting}
        onConfirm={() => removing && void removePhoto(removing.id)}
        onCancel={() => setRemoving(null)}
      />

      <Dialog
        visible={lastPhoto !== null}
        title={P14_COPY.lastTitle}
        body={P14_COPY.lastBody}
        confirmLabel="Hide project"
        secondary={{
          label: 'Save as draft',
          onPress: () => lastPhoto && void removePhoto(lastPhoto, 'draft'),
        }}
        onConfirm={() => lastPhoto && void removePhoto(lastPhoto, 'hidden')}
        onCancel={() => setLastPhoto(null)}
      />

      <Dialog
        visible={hideOnly}
        title={P14_COPY.hideOnlyTitle}
        body={P14_COPY.hideOnlyBody}
        confirmLabel="Hide anyway"
        onConfirm={() => void hide()}
        onCancel={() => setHideOnly(false)}
      />

      <Dialog
        visible={blocked !== null}
        title={PORTFOLIO_COPY.publishBlockedTitle}
        body={PORTFOLIO_COPY.publishBlockedBody}
        confirmLabel="Close"
        hideCancel
        onConfirm={() => setBlocked(null)}
        onCancel={() => setBlocked(null)}
      >
        <View accessibilityRole="list">
          {(blocked ?? []).map((r) => {
            const fix = CANNOT_PUBLISH_FIX[r];
            return (
              <View key={r} style={styles.reason}>
                <CircleAlert
                  size={size.iconMd}
                  strokeWidth={size.iconStroke}
                  absoluteStrokeWidth
                  color={color.dangerText}
                />
                <Text variant="body" style={styles.flex}>
                  {CANNOT_PUBLISH_COPY[r]}
                </Text>
                {fix ? (
                  <LinkAction
                    label="Fix"
                    accessibilityLabel={`Fix: ${CANNOT_PUBLISH_COPY[r]}`}
                    onPress={() => {
                      setBlocked(null);
                      setStep(fix);
                    }}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      </Dialog>

      <DeleteDialog
        title={title}
        state={deleting}
        onConfirm={() => void removeProject()}
        onCancel={() => setDeleting(null)}
      />

      <Dialog
        visible={leave !== null}
        title={leave?.kind === 'uploads' ? PORTFOLIO_COPY.leaveTitle : P14_COPY.discardTitle}
        body={leave?.kind === 'uploads' ? PORTFOLIO_COPY.leaveBody : leaveBody(dirty)}
        confirmLabel={leave?.kind === 'uploads' ? 'Stay' : 'Keep editing'}
        cancelLabel={leave?.kind === 'uploads' ? 'Leave' : 'Discard'}
        onConfirm={() => setLeave(null)}
        onCancel={() => {
          const go = leave?.go;
          setLeave(null);
          if (go) leaveNow(go);
        }}
      />
    </ProScreen>
  );
}

const photoCount = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);

/** The step heading row: title 3 and a caption count on the right (sheet `head`). */
function Head({ title, right }: { title: string; right?: string }) {
  return (
    <View style={styles.head}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      {right ? (
        <Text variant="caption" tone="secondary" style={styles.tabular}>
          {right}
        </Text>
      ) : null}
    </View>
  );
}

function PreviewPhoto({
  image,
  label,
  onPress,
}: {
  image: PortfolioImage;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens the photo"
      onPress={onPress}
      style={styles.previewPhoto}
    >
      {image.display_url ? (
        <CroppedImage uri={image.display_url} crop={image.crop} frameAspect={4 / 3} />
      ) : null}
    </Pressable>
  );
}

function DeleteDialog({
  title,
  state,
  onConfirm,
  onCancel,
}: {
  title: string;
  state: { submitting: boolean; failed: boolean } | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      visible={state !== null}
      title={`Delete '${title}'?`}
      body={P14_COPY.deleteBody}
      confirmLabel="Delete project"
      submittingLabel="Deleting"
      cancelLabel="Keep"
      destructive
      submitting={!!state?.submitting}
      banner={
        state?.failed ? (
          <Banner
            tone="danger"
            urgent
            title={PORTFOLIO_COPY.deleteFailedTitle}
            message={PORTFOLIO_COPY.deleteFailedBody}
          />
        ) : null
      }
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/**
 * Step 3 Details: the name, the category from the owner's own categories, services from their
 * services in that category (absent when none), room type from the schema list, locality from
 * the active Gurugram localities, year, description and the rights confirmation. No client
 * name, address, cost or budget field exists.
 */
function DetailsStep({
  form,
  errors,
  project,
  categories,
  services,
  localities,
  localityError,
  onRetryLocalities,
  onChange,
  onTitleBlur,
}: {
  form: DetailsForm;
  errors: Record<string, string>;
  project: PortfolioProjectDetail;
  categories: { id: string; name: string }[];
  services: { id: string; name: string; category_id: string }[];
  localities: Locality[] | null;
  localityError: boolean;
  onRetryLocalities: () => void;
  onChange: (patch: Partial<DetailsForm>) => void;
  onTitleBlur: () => void;
}) {
  const inCategory = services.filter(
    (s) => s.category_id === form.category_id || form.service_ids.includes(s.id),
  );
  const localityOptions = (localities ?? []).map((l) => ({ value: l.id, label: l.name }));
  if (project.locality && !localityOptions.some((o) => o.value === project.locality!.id))
    localityOptions.unshift({ value: project.locality.id, label: project.locality.name });
  const description = form.description;
  const over = description.length > DESCRIPTION_MAX;
  return (
    <>
      <Head title="Details" />
      <TextField
        label="Project name"
        value={form.title}
        onChangeText={(title) => onChange({ title })}
        onBlur={onTitleBlur}
        maxLength={TITLE_MAX}
        showCounter
        error={errors.title}
      />
      <Select
        label="Category"
        value={form.category_id}
        options={categories.map((c) => ({ value: c.id, label: c.name }))}
        error={errors.category_id ?? (form.category_id ? null : P14_COPY.categoryGone)}
        onChange={(category_id) =>
          onChange({
            category_id,
            service_ids: form.service_ids.filter(
              (sid) => services.find((s) => s.id === sid)?.category_id === category_id,
            ),
          })
        }
      />
      {inCategory.length ? (
        <Stack gap={8}>
          <Text variant="small" tone="secondary">
            Services
          </Text>
          <Row gap={8} wrap>
            {inCategory.map((s) => {
              const on = form.service_ids.includes(s.id);
              return (
                <FilterChip
                  key={s.id}
                  label={s.name}
                  selected={on}
                  onPress={() =>
                    onChange({
                      service_ids: on
                        ? form.service_ids.filter((x) => x !== s.id)
                        : [...form.service_ids, s.id],
                    })
                  }
                />
              );
            })}
          </Row>
          {errors.service_ids ? (
            <Text variant="caption" style={styles.danger}>
              {errors.service_ids}
            </Text>
          ) : null}
        </Stack>
      ) : null}
      <Select
        label="Room type"
        optional
        value={form.room_type}
        options={ROOMS}
        onChange={(v) => onChange({ room_type: v as RoomType })}
      />
      {/* P-14 Ideas tagging (MB-4): absent while features.canvas is off. */}
      <IdeasTagging projectId={project.id} images={project.images} />
      <Select
        label="Locality"
        optional
        value={form.locality_id}
        options={localityOptions}
        loading={!localities && !localityError}
        loadError={
          localityError
            ? {
                title: "We couldn't load the localities",
                message: 'Try again.',
                onRetry: onRetryLocalities,
              }
            : null
        }
        error={errors.locality_id}
        onChange={(locality_id) => onChange({ locality_id })}
      />
      <Select
        label="Year"
        optional
        value={form.year === null ? null : String(form.year)}
        options={YEARS}
        error={errors.year}
        onChange={(v) => onChange({ year: Number(v) })}
      />
      <View style={styles.counted}>
        <TextField
          label="Description"
          optional
          multiline
          value={description}
          error={errors.description}
          onChangeText={(d) => onChange({ description: d })}
        />
        <Text
          variant="caption"
          style={[styles.counter, over ? styles.danger : undefined]}
          accessibilityLiveRegion={description.length >= DESCRIPTION_MAX - 20 ? 'polite' : 'none'}
        >
          {description.length}/{DESCRIPTION_MAX}
        </Text>
      </View>
      <Checkbox
        label={RIGHTS_CONFIRMATION}
        checked={form.rights}
        onChange={(rights) => onChange({ rights })}
      />
    </>
  );
}

const styles = StyleSheet.create({
  steps: { paddingHorizontal: size.gutter, gap: space[8] },
  pill: { paddingRight: space[4] },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  tabular: { fontVariant: ['tabular-nums'] },
  start: { alignSelf: 'flex-start' },
  links: { flexDirection: 'row', justifyContent: 'center', gap: space[24] },
  flex: { flex: 1 },
  reason: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[12],
    paddingVertical: space[12],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  previewPhoto: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
  },
  counted: { gap: space[4] },
  counter: { alignSelf: 'flex-end', color: color.textTertiary, fontVariant: ['tabular-nums'] },
  danger: { color: color.dangerText },
});
