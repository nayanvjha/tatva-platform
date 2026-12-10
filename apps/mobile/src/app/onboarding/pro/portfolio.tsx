import {
  PORTFOLIO_LIMITS,
  type CreatePortfolioProject,
  type PortfolioImage,
  type PortfolioProjectOwn,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import * as ImagePicker from 'expo-image-picker';
import { router, useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Choice';
import { ListRow } from '@/components/Display';
import { ImageGrid } from '@/components/ImageGrid';
import { Stack } from '@/components/Layout';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { Bone, Bones, RoleCard } from '@/components/pro/parts';
import { PortfolioPhotoTips } from '@/components/pro/PortfolioPhotoTips';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  CANNOT_PUBLISH_COPY,
  cannotPublishReasons,
  notUploadedTitle,
  onlyWaitingForPhotos,
  PORTFOLIO_COPY,
  portfolioApi,
  portfolioErrorCopy,
  RIGHTS_CONFIRMATION,
  useProject,
} from '@/lib/portfolio';
import { usePortfolioUploads } from '@/lib/portfolio-uploads';
import { OFFLINE_CONTINUE, useProfessionalRole } from '@/lib/pro-onboarding';
import { saveStep } from '@/lib/professional';
import { trackProStep } from '@/lib/onboarding-events';
import { space } from '@/theme';

/** `limits.professional.min_onboarding_images` (D-P6-09): photos counted toward onboarding. */
export const ONBOARDING_PHOTOS = 3;
const MAX = PORTFOLIO_LIMITS.images_per_project_max;
const TITLE_MIN = PORTFOLIO_LIMITS.title_min;
const TITLE_MAX = PORTFOLIO_LIMITS.title_max;

/** Stages that count toward the 3 (addendum B1): checking, waiting for review and ready. */
const COUNTED = new Set(['checking', 'waiting_for_review', 'ready']);

export const P05_COPY = {
  title: 'Show your work',
  intro: 'Add at least 3 photos from one project. You can add more projects later.',
  nameLabel: 'Project name',
  namePlaceholder: 'Living room, DLF Phase 3',
  nameHelper: '3 to 80 characters',
  nameShort: 'Give the project a name of 3 to 80 characters.',
  reasonName: 'Name your project to continue',
  reasonRights: 'Confirm you have the right to publish these photos',
  loading: 'Loading your project',
  heldTitle: 'Held for review',
  heldBody:
    "Our team will check this photo. It doesn't count toward your 3; add another to continue now.",
  sourceTitle: 'Add photos',
  sourceNote: 'You can choose several photos at once. Location data is removed from every photo.',
  cameraTitle: "Tatva can't use the camera.",
  cameraBody: 'Allow camera access in Settings, or choose from your photos instead.',
  libraryTitle: "Tatva can't open your photos.",
  libraryBody: 'Allow photo access in Settings, or take a photo instead.',
  removeTitle: 'Remove this photo?',
  removeBody: 'It will be deleted from the project.',
  loadFailedTitle: "We couldn't load your project",
} as const;

const validTitle = (t: string) => {
  const n = t.trim().length;
  return n >= TITLE_MIN && n <= TITLE_MAX;
};

/** "{n} of 3 photos ready" counts ready photos only (addendum B1). */
export function countLine(ready: number, atLimit: boolean): string {
  if (ready < ONBOARDING_PHOTOS) return `${ready} of ${ONBOARDING_PHOTOS} photos ready`;
  return atLimit ? `${ready} photos ready.` : `${ready} photos ready. You can add up to ${MAX}.`;
}

/**
 * The photo reason (F18): "{n} more photo(s) still uploading" when photos in flight would make up
 * the shortfall, else "Add {n} more photo(s) to continue".
 */
export function photoReason(short: number, inFlight: number): string {
  if (inFlight >= short)
    return short === 1
      ? '1 more photo is still uploading'
      : `${short} more photos are still uploading`;
  return short === 1 ? 'Add 1 more photo to continue' : `Add ${short} more photos to continue`;
}

const oldest = (list: PortfolioProjectOwn[]) =>
  [...list].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0];

/**
 * P-05 First portfolio project (pro-portfolio sheet, media-upload P-05 frames): one project name,
 * at least 3 photos and the rights confirmation. The draft is created on the first valid name
 * (on blur, or when a finished photo needs it); a photo chosen before the name is valid uploads
 * and waits to attach until the name is valid (D-P6-83). Resume opens the oldest project.
 * Continue publishes; a refusal whose only reason is photos still being checked continues too
 * (the project stays a Draft) and onboarding moves to P-06, verification (D-P7-23).
 */
export default function PortfolioStep() {
  const toast = useToast();
  const offline = useOffline();
  const { forget } = useAuth();
  const role = useProfessionalRole();
  const navigation = useNavigation();

  // Resume: the oldest non-deleted project (P6-PLAN §7).
  const [projectId, setProjectId] = useState<string | null>(null);
  const [resume, setResume] = useState<'loading' | 'done' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    portfolioApi
      .list()
      .then((list) => {
        if (!active) return;
        const first = oldest(list);
        if (first) {
          projectIdRef.current = first.id;
          setProjectId(first.id);
        }
        setResume('done');
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof ApiError && err.code === 'ROLE_REQUIRED') role.markRefused();
        setResume('error');
      });
    return () => {
      active = false;
    };
    // `role` changes identity each render; only a new attempt reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const { project, setProject, loading, mergeImage, dropImage } = useProject(projectId);

  const [title, setTitle] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [rights, setRights] = useState(false);
  // Resume restores the name and the tick once, in the same render as the photos.
  const [seeded, setSeeded] = useState(false);
  if (project && !seeded) {
    setSeeded(true);
    setTitle(project.title);
    setRights(project.rights_confirmed);
  }

  // The draft: one Idempotency-Key per screen session and body, so a retry never makes two.
  const titleRef = useRef(title);
  const rightsRef = useRef(rights);
  useEffect(() => {
    titleRef.current = title;
    rightsRef.current = rights;
  }, [title, rights]);
  const projectIdRef = useRef<string | null>(null);
  const creating = useRef<Promise<string> | null>(null);
  const keyFor = useRef<{ body: string; key: string } | null>(null);
  const waiters = useRef<{ resolve: (id: string) => void; reject: (e: unknown) => void }[]>([]);

  const createDraft = useCallback((): Promise<string> => {
    if (projectIdRef.current) return Promise.resolve(projectIdRef.current);
    if (creating.current) return creating.current;
    const body: CreatePortfolioProject = { title: titleRef.current.trim() };
    if (rightsRef.current) body.rights_confirmed = true;
    const json = JSON.stringify(body);
    if (keyFor.current?.body !== json) keyFor.current = { body: json, key: uuidV4() };
    creating.current = portfolioApi
      .create(body, keyFor.current.key, 'P-05')
      .then((p) => {
        projectIdRef.current = p.id;
        setSeeded(true);
        setProject(p);
        setProjectId(p.id);
        return p.id;
      })
      .finally(() => {
        creating.current = null;
      });
    return creating.current;
  }, [setProject]);

  /** A finished photo needs the project: create it now, or wait for a valid name. */
  const ensureProject = useCallback((): Promise<string> => {
    if (projectIdRef.current) return Promise.resolve(projectIdRef.current);
    if (validTitle(titleRef.current)) return createDraft();
    return new Promise((resolve, reject) => waiters.current.push({ resolve, reject }));
  }, [createDraft]);

  const titleOk = validTitle(title);
  useEffect(() => {
    if (!titleOk || waiters.current.length === 0) return;
    const pending = waiters.current;
    waiters.current = [];
    createDraft().then(
      (id) => pending.forEach((w) => w.resolve(id)),
      (err: unknown) => pending.forEach((w) => w.reject(err)),
    );
  }, [titleOk, createDraft]);

  const onAttached = useCallback((image: PortfolioImage) => mergeImage(image), [mergeImage]);
  const up = usePortfolioUploads({
    projectId,
    ensureProject,
    images: project?.images ?? [],
    onAttached,
    onBlockedRemoved: dropImage,
  });

  // Leaving with transfers running asks first (Back, Android back, gesture).
  const busyRef = useRef(false);
  useEffect(() => {
    busyRef.current = up.busy;
  }, [up.busy]);
  const pendingLeave = useRef<(() => void) | null>(null);
  const [leave, setLeave] = useState(false);
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (!busyRef.current) return;
        e.preventDefault();
        pendingLeave.current = () => navigation.dispatch(e.data.action);
        setLeave(true);
      }),
    [navigation],
  );

  // Camera notice: back from Settings with access granted, the notice goes (no Toast).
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

  const [source, setSource] = useState(false);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; submitting: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<{ title: string; lines: string[] } | null>(null);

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
      if ((await up.takePhoto()) === 'denied') setCameraDenied(true);
      else setCameraDenied(false);
    } catch {
      setCameraDenied(true);
    } finally {
      setSource(false);
    }
  }

  function blurName() {
    const t = title.trim();
    setTitleError(t.length > 0 && t.length < TITLE_MIN ? P05_COPY.nameShort : null);
    if (!validTitle(title) || offline) return;
    if (!projectIdRef.current) {
      createDraft().catch((err: unknown) => toast(portfolioErrorCopy(err)));
    } else if (project && t !== project.title) {
      portfolioApi
        .update(projectIdRef.current, { title: t })
        .then(setProject)
        .catch(() => undefined); // Continue sends the name again.
    }
  }

  function tick(next: boolean) {
    setRights(next);
    const id = projectIdRef.current;
    // Saved at once so a return restores it; Continue sends it again if this fails.
    if (id && !offline)
      portfolioApi
        .update(id, { rights_confirmed: next })
        .then(setProject)
        .catch(() => undefined);
  }

  async function next() {
    setSaving(true);
    setProblem(null);
    try {
      const id = await createDraft();
      const changes: { title?: string; rights_confirmed?: boolean } = {};
      if (title.trim() !== project?.title) changes.title = title.trim();
      if (!project?.rights_confirmed) changes.rights_confirmed = true;
      if (Object.keys(changes).length) setProject(await portfolioApi.update(id, changes));
      try {
        setProject(await portfolioApi.update(id, { status: 'published' }));
      } catch (err) {
        // Photos still waiting for review: the project stays a Draft and onboarding moves on.
        if (!onlyWaitingForPhotos(err)) throw err;
      }
      trackProStep('portfolio');
      await saveStep('P-06');
      router.push('/onboarding/pro/verification');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') {
        await forget();
        router.replace('/sign-in');
        return;
      }
      if (err instanceof ApiError && err.code === 'ROLE_REQUIRED') {
        role.markRefused();
        return;
      }
      const reasons = cannotPublishReasons(err);
      setProblem(
        reasons
          ? {
              title: PORTFOLIO_COPY.publishBlockedTitle,
              lines: reasons.map((r) => CANNOT_PUBLISH_COPY[r]),
            }
          : { title: portfolioErrorCopy(err), lines: [] },
      );
    } finally {
      setSaving(false);
    }
  }

  async function removePhoto() {
    const id = projectIdRef.current;
    if (!removing || !id) return;
    setRemoving({ ...removing, submitting: true });
    try {
      await portfolioApi.removeImage(id, removing.id);
      dropImage(removing.id);
      up.forgetImage(removing.id);
      setRemoving(null);
    } catch (err) {
      setRemoving(null);
      toast(portfolioErrorCopy(err));
    }
  }

  async function setCover(imageId: string) {
    const id = projectIdRef.current;
    setActionsFor(null);
    if (!id) return;
    try {
      setProject(await portfolioApi.update(id, { cover_image_id: imageId }));
    } catch (err) {
      toast(portfolioErrorCopy(err));
    }
  }

  const frame = { progress: { step: 5, label: 'Your work' } };
  const head = (
    <Stack gap={8}>
      <Text variant="title1" accessibilityRole="header">
        {P05_COPY.title}
      </Text>
      <Text variant="small" tone="secondary">
        {P05_COPY.intro}
      </Text>
    </Stack>
  );
  const rightsBlock = (
    <Stack gap={8}>
      <Checkbox label={RIGHTS_CONFIRMATION} checked={rights} onChange={tick} />
      <Text variant="caption" tone="tertiary">
        {PORTFOLIO_COPY.locationRemoved}
      </Text>
      <PortfolioPhotoTips />
    </Stack>
  );

  if (role.mismatch) {
    return (
      <ProScreen {...frame}>
        <RoleCard
          switching={role.switching}
          error={role.error}
          onSwitch={() =>
            void role.switchToProfessional().then((ok) => {
              if (ok) {
                setResume('loading');
                setAttempt((a) => a + 1);
              }
            })
          }
        />
      </ProScreen>
    );
  }

  if (resume === 'error') {
    return (
      <ProScreen {...frame}>
        {head}
        <ErrorState
          title={P05_COPY.loadFailedTitle}
          message="Try again."
          onRetry={() => {
            setResume('loading');
            setAttempt((a) => a + 1);
          }}
        />
      </ProScreen>
    );
  }

  if (resume === 'loading' || loading) {
    return (
      <ProScreen
        {...frame}
        footer={
          <StepAction
            label="Continue"
            disabled
            reason={P05_COPY.loading}
            onPress={() => undefined}
          />
        }
      >
        {head}
        <Bones label={P05_COPY.loading}>
          <Bone width={120} height={space[12] + space[2]} />
          <Bone width="100%" height={space[48] + space[4]} />
        </Bones>
        <ImageGrid title="" photos={[]} loading />
        {rightsBlock}
      </ProScreen>
    );
  }

  const images = project?.images ?? [];
  const ready = images.filter((i) => i.file_state.stage === 'ready').length;
  const counted = images.filter((i) => COUNTED.has(i.file_state.stage)).length;
  const held = images.some((i) => i.file_state.stage === 'held');
  const short = Math.max(0, ONBOARDING_PHOTOS - counted);
  const reason = !titleOk
    ? P05_COPY.reasonName
    : short > 0
      ? photoReason(short, up.inFlight)
      : !rights
        ? P05_COPY.reasonRights
        : offline
          ? OFFLINE_CONTINUE
          : null;

  const addReason =
    up.addBlock === 'offline'
      ? PORTFOLIO_COPY.offlineUpload
      : up.addBlock === 'rate_limited'
        ? (up.rateLimit?.line ?? null)
        : up.addBlock === 'limit'
          ? PORTFOLIO_COPY.limitOnboarding
          : null;
  const gridTitle = title.trim() || P05_COPY.nameLabel;
  const position = actionsFor ? up.photos.findIndex((p) => p.key === actionsFor) + 1 : 0;
  const actionImage = images.find((i) => i.id === actionsFor);

  return (
    <ProScreen
      {...frame}
      footer={
        <StepAction
          label="Continue"
          loading={saving}
          disabled={!!reason}
          reason={reason}
          onPress={() => void next()}
        />
      }
    >
      {problem ? (
        <Banner
          tone="danger"
          urgent
          title={problem.title}
          message={problem.lines.length ? problem.lines.join('\n') : undefined}
        />
      ) : null}
      {head}
      <TextField
        label={P05_COPY.nameLabel}
        placeholder={P05_COPY.namePlaceholder}
        helper={P05_COPY.nameHelper}
        value={title}
        onChangeText={(t) => {
          setTitle(t);
          if (titleError && validTitle(t)) setTitleError(null);
        }}
        onBlur={blurName}
        maxLength={TITLE_MAX}
        showCounter
        error={titleError}
        returnKeyType="done"
      />
      {cameraDenied ? (
        <Banner
          tone="neutral"
          icon="camera-off"
          title={P05_COPY.cameraTitle}
          message={P05_COPY.cameraBody}
          action={
            <View style={styles.noticeActions}>
              <Button
                label="Open settings"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => void Linking.openSettings()}
              />
              <Button
                label="Choose from photos"
                variant="tertiary"
                size="sm"
                fullWidth={false}
                disabled={!!up.addBlock}
                onPress={() => void chooseFromLibrary()}
              />
            </View>
          }
        />
      ) : null}
      {libraryOff ? (
        <Banner
          tone="neutral"
          icon="image-missing"
          title={P05_COPY.libraryTitle}
          message={P05_COPY.libraryBody}
          action={
            <View style={styles.noticeActions}>
              <Button
                label="Open settings"
                variant="secondary"
                size="sm"
                fullWidth={false}
                onPress={() => void Linking.openSettings()}
              />
              <Button
                label="Take a photo"
                variant="tertiary"
                size="sm"
                fullWidth={false}
                disabled={!!up.addBlock}
                onPress={() => void takePhoto()}
              />
            </View>
          }
        />
      ) : null}
      {up.notUploaded > 0 && !offline ? (
        <Banner
          tone="neutral"
          title={notUploadedTitle(up.notUploaded)}
          message={PORTFOLIO_COPY.droppedBody}
        />
      ) : null}
      <Stack gap={8}>
        <ImageGrid
          title={gridTitle}
          photos={up.photos}
          add={{ onPress: () => setSource(true), disabled: !!up.addBlock, reason: addReason }}
          placeholders={ONBOARDING_PHOTOS}
          onCancel={up.cancel}
          onRetry={up.retry}
          onRemove={(key) => {
            if (!up.remove(key)) setRemoving({ id: key, submitting: false });
          }}
          onMore={setActionsFor}
        />
        <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite">
          {countLine(ready, up.addBlock === 'limit')}
        </Text>
      </Stack>
      {held ? (
        <Banner
          tone="warning"
          icon="status-pending"
          title={P05_COPY.heldTitle}
          message={P05_COPY.heldBody}
        />
      ) : null}
      {rightsBlock}

      <BottomSheet
        visible={source}
        onClose={() => setSource(false)}
        title={P05_COPY.sourceTitle}
        footer={
          <Button label="Cancel" variant="tertiary" size="md" onPress={() => setSource(false)} />
        }
      >
        <ListRow
          title="Choose from photos"
          supporting={`Pick up to ${up.freeSlots}`}
          onPress={() => void chooseFromLibrary()}
        />
        <ListRow title="Take a photo" onPress={() => void takePhoto()} />
        <Text variant="caption" tone="tertiary">
          {P05_COPY.sourceNote}
        </Text>
      </BottomSheet>

      <BottomSheet
        visible={actionsFor !== null}
        onClose={() => setActionsFor(null)}
        title={`Photo ${position} of ${up.photos.length}`}
      >
        {actionImage && !actionImage.is_cover ? (
          <ListRow title="Set as cover" onPress={() => void setCover(actionImage.id)} />
        ) : null}
        <ListRow
          title="Remove"
          destructive
          onPress={() => {
            const id = actionsFor;
            setActionsFor(null);
            if (id) setRemoving({ id, submitting: false });
          }}
        />
      </BottomSheet>

      <Dialog
        visible={removing !== null}
        title={P05_COPY.removeTitle}
        body={P05_COPY.removeBody}
        confirmLabel="Remove"
        submittingLabel="Removing"
        cancelLabel="Keep"
        destructive
        submitting={!!removing?.submitting}
        onConfirm={() => void removePhoto()}
        onCancel={() => setRemoving(null)}
      />

      <Dialog
        visible={leave}
        title={PORTFOLIO_COPY.leaveTitle}
        body={PORTFOLIO_COPY.leaveBody}
        confirmLabel="Stay"
        cancelLabel="Leave"
        onConfirm={() => setLeave(false)}
        onCancel={() => {
          setLeave(false);
          busyRef.current = false;
          pendingLeave.current?.();
        }}
      />
    </ProScreen>
  );
}

const styles = StyleSheet.create({
  noticeActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginTop: space[4] },
});
