import { router } from 'expo-router';
import {
  Camera,
  CameraOff,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  DoorOpen,
  FileX,
  ImageOff,
  Images,
  Sun,
  UserX,
  Users,
  type LucideIcon,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, StyleSheet, View } from 'react-native';
import { AI_TERMINAL_STATUSES, ROOM_PHOTOS_MAX, type AiRunStatus } from '@tatva/contracts';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { Banner } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { aiApi, useAiStatus } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { featureState, useFeatures } from '@/lib/features';
import { cameraAccess, deviceCheck, photosDenied, pickRoomPhoto } from '@/lib/room-photo';
import { roomsApi } from '@/lib/rooms';
import { uploadFile, UploadFailed, type PickedImage } from '@/lib/upload';
import { color, radius, size, space } from '@/theme';
import { AIConsentSheet } from './AIConsentSheet';
import { RoomExtraViews, type ExtraView } from './RoomExtraViews';
import { runErrorText } from './copy';
import { REDESIGN } from './redesign-copy';
import { GONE, PHOTO, RESULT, VIEWS, type PhotoResult } from './room-copy';
import { useAiConsent } from './useAiConsent';

/** The run is read every 2 s while the room is read (08 §2.7 cadence). */
export const READ_POLL_MS = 2_000;
/** "Long reading" after this long (the sheet's {n} seconds; PROPOSED 20 s, D-TB-25). */
export const LONG_READING_MS = 20_000;
/** A photo still being scanned is checked once more after 5 s (D-TB-22). */
export const STILL_CHECKING_RETRY_MS = 5_000;

type Source = 'camera' | 'library';
type Denied = 'camera' | 'photos' | 'both';

export type PhotoPhase =
  | { k: 'empty' }
  | { k: 'denied'; which: Denied }
  | { k: 'refused'; reason: PhotoResult }
  | { k: 'queued'; picked: PickedImage }
  | { k: 'uploading'; picked: PickedImage; progress: number }
  | { k: 'upload_failed'; picked: PickedImage; progress: number }
  | { k: 'result'; picked: PickedImage; fileId: string; result: PhotoResult }
  | { k: 'reading'; picked: PickedImage; fileId: string; long: boolean }
  | {
      k: 'reading_failed';
      picked: PickedImage;
      fileId: string;
      accept: boolean;
      errorText?: string | null;
    }
  /** EC-008: reading is not set up (no provider key); the photo is saved in a room. */
  | { k: 'saved'; picked: PickedImage; fileId: string };

const ICON: Record<PhotoResult, LucideIcon> = {
  good: CircleCheck,
  too_dark: Sun,
  blurred: Sun,
  too_close: Sun,
  person: UserX,
  document: FileX,
  not_a_room: ImageOff,
  wrong_file: FileX,
  too_large: FileX,
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stages under the photo while it uploads and is read (sheet `stages`). */
function Stages({ upTo }: { upTo: 'uploading' | 'reading' }) {
  const items: [string, 'done' | 'run' | 'todo'][] = [
    [PHOTO.checking, 'done'],
    [PHOTO.uploading, upTo === 'uploading' ? 'run' : 'done'],
    [PHOTO.reading, upTo === 'reading' ? 'run' : 'todo'],
  ];
  return (
    <View accessibilityRole="list" style={styles.stages}>
      {items.map(([t, s]) => (
        <View key={t} style={styles.stage} accessibilityLabel={s === 'done' ? `${t}, done` : t}>
          {s === 'done' ? (
            <CircleCheck size={20} color={color.successText} />
          ) : s === 'run' ? (
            <ActivityIndicator size="small" color={color.textSecondary} />
          ) : (
            <CircleDashed size={20} color={color.textTertiary} />
          )}
          <Text variant="small" tone={s === 'todo' ? 'tertiary' : 'primary'}>
            {t}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The photo frame: the empty guide, the picked photo (letterboxed, never cropped) or a message. */
function Shot({ phase }: { phase: PhotoPhase }) {
  if (phase.k === 'denied' || phase.k === 'refused') {
    const msg =
      phase.k === 'denied'
        ? { camera: PHOTO.cameraDenied, photos: PHOTO.photosDenied, both: PHOTO.bothDenied }[
            phase.which
          ]
        : (GONE[phase.reason] ?? '');
    const Icon =
      phase.k === 'denied' ? (phase.which === 'photos' ? ImageOff : CameraOff) : ICON[phase.reason];
    return (
      <View testID="ai-photo-shot-message" accessible accessibilityLabel={msg} style={styles.shot}>
        <Icon size={24} color={color.textSecondary} />
        <Text variant="small" tone="secondary" style={styles.center}>
          {msg}
        </Text>
      </View>
    );
  }
  if (phase.k === 'empty') {
    return (
      <View
        testID="ai-photo-empty"
        accessible
        accessibilityLabel={PHOTO.emptyLabel}
        style={styles.shot}
      >
        <Text variant="caption" tone="tertiary">
          {PHOTO.emptyHint}
        </Text>
      </View>
    );
  }
  return (
    <View style={styles.shot}>
      <Image
        testID="ai-photo-image"
        accessibilityLabel={PHOTO.photoLabel}
        source={{ uri: phase.picked.uri }}
        resizeMode="contain"
        style={styles.image}
      />
    </View>
  );
}

/**
 * AI-02 "Room photo" (sheet B02; prompt 66.2). Consent comes first: the AIConsentSheet opens before
 * any camera or photo permission is asked or any picker opens (66:383-384). Then the phone checks
 * the type and size, the photo uploads as a private `ai_input` file, the server checks it (the nine
 * results, D-TB-12), and "Use this photo" starts the reading. A refused photo leaves the screen at
 * once. Offline, a chosen photo waits on the phone and uploads when the connection returns.
 * The "Camera with overlay" frame waits for the next native build (D-TB-18).
 */
/** Wall Studio: `intent: 'redesign'` (from "Design your wall") goes straight to the redesign setup once the room is saved. */
export function RoomPhoto({ intent }: { intent?: 'redesign' } = {}) {
  const { state: auth } = useAuth();
  const me = auth.kind === 'signed_in' ? auth.me : null;
  const offline = useIsOffline();
  const toast = useToast();
  const { status, reload } = useAiStatus();
  // EC-009: the redesign starts from the saved room; it shows "Not set up yet" there without a key.
  const redesignOn = featureState(useFeatures(), 'ai_redesign') !== 'off';
  // The start the person tapped before agreeing goes on after "Agree and continue" (and only then).
  const pending = useRef<Source | null>(null);
  const proceedRef = useRef<((s: Source) => Promise<void>) | null>(null);
  const consent = useAiConsent({
    status,
    role: 'homeowner',
    onChanged: () => {
      reload();
      const source = pending.current;
      pending.current = null;
      if (source) void proceedRef.current?.(source);
    },
    onSettled: () => {
      pending.current = null;
    },
  });
  const needsConsent = status === null || status.consent.required || !status.consent.given_at;

  const [phase, setPhase] = useState<PhotoPhase>({ k: 'empty' });
  const [prePrompt, setPrePrompt] = useState(false);
  const [help, setHelp] = useState(false);
  const [stopAsk, setStopAsk] = useState(false);
  // EC-008 (D-EC-0801): the saved room for this photo and its extra views. Null while room photos
  // are off on the server (404), when the one-photo flow (TB-2) carries on unchanged.
  const [room, setRoom] = useState<{ setId: string; lowResolution: boolean } | null>(null);
  const [views, setViews] = useState<ExtraView[]>([]);
  // Wall Studio: from "Design your wall", the saved room opens the redesign setup without a stop.
  const jumped = useRef(false);
  useEffect(() => {
    if (intent !== 'redesign' || !redesignOn || jumped.current) return;
    if (phase.k !== 'saved' || !room) return;
    jumped.current = true;
    router.replace({ pathname: '/ai/redesign/[id]', params: { id: 'new', set: room.setId } });
  }, [intent, redesignOn, phase.k, room]);
  const abort = useRef<AbortController | null>(null);
  const created = useRef<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      abort.current?.abort();
    },
    [],
  );
  const set = useCallback((p: PhotoPhase) => {
    if (alive.current) setPhase(p);
  }, []);

  // First AI action on this screen: the consent sheet, before anything else (sheet B02 frame 2).
  const asked = useRef(false);
  const { openFirstUse } = consent;
  useEffect(() => {
    if (asked.current || status === null || !needsConsent || offline || !me) return;
    asked.current = true;
    openFirstUse();
  }, [status, needsConsent, offline, me, openFirstUse]);

  /** Saves the room with its main photo; any failure keeps the one-photo flow. */
  const saveRoom = useCallback(async (fileId: string) => {
    setViews([]);
    try {
      const saved = await roomsApi.createSet([fileId]);
      const main = saved.photos[0];
      setRoom({ setId: saved.id, lowResolution: !!main?.warnings.includes('low_resolution') });
      return true;
    } catch {
      setRoom(null);
      return false;
    }
  }, []);

  const upload = useCallback(
    async (picked: PickedImage) => {
      const controller = new AbortController();
      abort.current = controller;
      created.current = null;
      set({ k: 'uploading', picked, progress: 0 });
      let progress = 0;
      let fileId: string;
      try {
        const up = await uploadFile(picked, 'ai_input', {
          signal: controller.signal,
          onCreated: (id) => {
            created.current = id;
          },
          onProgress: (p) => {
            progress = p;
            if (!controller.signal.aborted) set({ k: 'uploading', picked, progress: p });
          },
        });
        fileId = up.fileId;
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof UploadFailed && err.kind === 'too_large')
          return set({ k: 'refused', reason: 'too_large' });
        return set({ k: 'upload_failed', picked, progress });
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const check = await aiApi.checkRoomPhoto(fileId);
          if (controller.signal.aborted) return;
          await saveRoom(fileId);
          if (controller.signal.aborted) return;
          return set({
            k: 'result',
            picked,
            fileId,
            result: check.result === 'ok' ? 'good' : (check.reasons[0] ?? 'good'),
          });
        } catch (err) {
          if (controller.signal.aborted) return;
          if (err instanceof ApiError && err.code === 'AI_PHOTO_REFUSED') {
            const reason = (err.details.reason as PhotoResult | undefined) ?? 'wrong_file';
            return set({ k: 'refused', reason });
          }
          // EC-008 (spec 12.4 item 1, D-EC-02): no provider key yet. The photo is kept in a room.
          if (
            err instanceof ApiError &&
            err.code === 'AI_DISABLED' &&
            err.details.reason === 'not_set_up' &&
            (await saveRoom(fileId))
          ) {
            if (controller.signal.aborted) return;
            return set({ k: 'saved', picked, fileId });
          }
          if (
            err instanceof ApiError &&
            err.code === 'AI_PHOTO_UNCLEAR' &&
            err.details.reason === 'still_checking' &&
            attempt === 0
          ) {
            await wait(STILL_CHECKING_RETRY_MS);
            continue;
          }
          return set({ k: 'upload_failed', picked, progress });
        }
      }
      set({ k: 'upload_failed', picked, progress });
    },
    [set, saveRoom],
  );

  const afterPick = useCallback(
    (picked: PickedImage) => {
      const refused = deviceCheck(picked);
      if (refused) return set({ k: 'refused', reason: refused });
      if (offline) return set({ k: 'queued', picked });
      void upload(picked);
    },
    [offline, set, upload],
  );

  const deniedNow = useCallback(
    async (source: Source) => {
      const other =
        source === 'camera' ? await photosDenied() : (await cameraAccess()) === 'denied';
      set({ k: 'denied', which: other ? 'both' : source === 'camera' ? 'camera' : 'photos' });
    },
    [set],
  );

  const pickFrom = useCallback(
    async (source: Source) => {
      const got = await pickRoomPhoto(source);
      if (got === 'denied') return deniedNow(source);
      if (got) afterPick(got);
    },
    [afterPick, deniedNow],
  );

  /** After consent: (camera) the pre-prompt when the system has not asked yet, then the picker. */
  const proceed = useCallback(
    async (source: Source) => {
      if (source === 'camera') {
        const access = await cameraAccess();
        if (access === 'ask') return setPrePrompt(true);
        if (access === 'denied') return deniedNow('camera');
      }
      await pickFrom(source);
    },
    [deniedNow, pickFrom],
  );
  useEffect(() => {
    proceedRef.current = proceed;
  }, [proceed]);

  /** Every start goes through here: consent first, before any permission or picker. */
  const start = useCallback(
    async (source: Source) => {
      if (needsConsent) {
        pending.current = source;
        consent.openFirstUse();
        return;
      }
      await proceed(source);
    },
    [needsConsent, consent, proceed],
  );

  // Back online: a photo the person already chose uploads now.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && phase.k === 'queued') {
      toast(PHOTO.backOnline);
      void upload(phase.picked);
    }
    wasOffline.current = offline;
  }, [offline, phase, toast, upload]);

  const read = useCallback(
    async (picked: PickedImage, fileId: string, accept: boolean) => {
      set({ k: 'reading', picked, fileId, long: false });
      const started = Date.now();
      try {
        // EC-008 (D-EC-0807): with a saved room, every view is read, main view first.
        let run = room
          ? await roomsApi.startReading(room.setId, accept || views.some((v) => v.warned))
          : await aiApi.readRoom(fileId, accept);
        while (!(AI_TERMINAL_STATUSES as readonly AiRunStatus[]).includes(run.status)) {
          if (!alive.current) return;
          await wait(READ_POLL_MS);
          if (!alive.current) return;
          if (Date.now() - started >= LONG_READING_MS)
            set({ k: 'reading', picked, fileId, long: true });
          run = await aiApi.run(run.id);
        }
        if (run.status === 'failed' || run.status === 'cancelled')
          return set({
            k: 'reading_failed',
            picked,
            fileId,
            accept,
            // ARD 03A and 03B: a stopped run, a bad request or a rejected photo has its own words.
            errorText: runErrorText(run.error_code),
          });
        router.replace({
          pathname: '/ai/room/[id]',
          params: { id: run.id, file: fileId, uri: picked.uri },
        });
      } catch {
        set({ k: 'reading_failed', picked, fileId, accept });
      }
    },
    [set, room, views],
  );

  async function stopUpload() {
    setStopAsk(false);
    abort.current?.abort();
    const id = created.current;
    created.current = null;
    set({ k: 'empty' });
    if (id) await aiApi.removeFile(id).catch(() => undefined);
  }

  function onBack() {
    if (phase.k === 'uploading') return setStopAsk(true);
    if (router.canGoBack()) router.back();
    else router.replace('/ai');
  }

  const takePhoto = (
    <Button label={PHOTO.takePhoto} icon={Camera} onPress={() => void start('camera')} />
  );
  const choosePhoto = (variant: 'primary' | 'secondary' = 'secondary') => (
    <Button
      label={PHOTO.choosePhoto}
      icon={Images}
      variant={variant}
      size={variant === 'primary' ? 'lg' : 'md'}
      onPress={() => void start('library')}
    />
  );
  const openSettings = (
    <Button
      label={PHOTO.openSettings}
      variant="secondary"
      size="md"
      onPress={() => void Linking.openSettings()}
    />
  );

  let footer: React.ReactNode;
  let after: React.ReactNode = null;
  let tips = false;
  let banner: React.ReactNode = null;
  switch (phase.k) {
    case 'empty':
      tips = true;
      footer = (
        <>
          {takePhoto}
          {choosePhoto()}
        </>
      );
      break;
    case 'denied':
      footer =
        phase.which === 'camera' ? (
          <>
            {choosePhoto('primary')}
            {openSettings}
          </>
        ) : phase.which === 'photos' ? (
          <>
            {takePhoto}
            {openSettings}
          </>
        ) : (
          <Button label={PHOTO.openSettings} onPress={() => void Linking.openSettings()} />
        );
      break;
    case 'refused': {
      const r = RESULT[phase.reason];
      after = (
        <>
          <View accessibilityLiveRegion="polite">
            <Banner tone="danger" title={r.title} message={r.message} icon={ICON[phase.reason]} />
          </View>
          <Text variant="caption" tone="tertiary">
            {PHOTO.notKept}
          </Text>
        </>
      );
      footer = <Button label={PHOTO.chooseAnother} onPress={() => void start('library')} />;
      break;
    }
    case 'result': {
      const r = RESULT[phase.result];
      const portrait = phase.picked.height > phase.picked.width;
      after = (
        <>
          <View accessibilityLiveRegion="polite">
            <Banner tone={r.tone} title={r.title} message={r.message} icon={ICON[phase.result]} />
          </View>
          {portrait ? (
            <Text variant="caption" tone="tertiary">
              {PHOTO.portrait}
            </Text>
          ) : null}
          {room?.lowResolution ? (
            <Text variant="caption" tone="secondary">
              {VIEWS.lowResolution}
            </Text>
          ) : null}
          {room ? (
            <RoomExtraViews
              setId={room.setId}
              max={ROOM_PHOTOS_MAX}
              checked
              views={views}
              onChange={setViews}
            />
          ) : null}
          <Button
            label={PHOTO.differentPhoto}
            variant="tertiary"
            onPress={() => set({ k: 'empty' })}
          />
        </>
      );
      footer =
        r.tone === 'success' ? (
          <Button
            label={PHOTO.useThis}
            onPress={() => void read(phase.picked, phase.fileId, false)}
          />
        ) : (
          <>
            <Button label={PHOTO.takeAgain} icon={Camera} onPress={() => void start('camera')} />
            <Button
              label={PHOTO.useAnyway}
              variant="tertiary"
              onPress={() => void read(phase.picked, phase.fileId, true)}
            />
          </>
        );
      break;
    }
    case 'saved':
      after = (
        <>
          <View accessibilityLiveRegion="polite">
            <Banner
              tone="neutral"
              title={VIEWS.savedTitle}
              message={VIEWS.savedMessage}
              icon={CircleCheck}
            />
          </View>
          {room ? (
            <RoomExtraViews
              setId={room.setId}
              max={ROOM_PHOTOS_MAX}
              checked={false}
              views={views}
              onChange={setViews}
            />
          ) : null}
          {room && redesignOn ? (
            <ListRow
              title={REDESIGN.entry}
              supporting={REDESIGN.entrySub}
              onPress={() =>
                router.push({
                  pathname: '/ai/redesign/[id]',
                  params: { id: 'new', set: room.setId },
                })
              }
            />
          ) : null}
        </>
      );
      footer = <Button label={VIEWS.done} onPress={() => router.replace('/ai')} />;
      break;
    case 'queued':
      banner = (
        <Banner tone="neutral" global title="You're offline" message={PHOTO.offlineBanner} />
      );
      footer = (
        <>
          <Button label={PHOTO.uploadWhenOnline} disabled onPress={() => undefined} />
          <Text variant="caption" tone="secondary" accessibilityRole="text">
            {PHOTO.queuedReason}
          </Text>
        </>
      );
      break;
    case 'uploading':
      after = (
        <>
          <Stages upTo="uploading" />
          <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
            {`${PHOTO.uploading} ${Math.round(phase.progress * 100)}%`}
          </Text>
        </>
      );
      footer = <Button label={PHOTO.uploading} loading onPress={() => undefined} />;
      break;
    case 'upload_failed':
      after = (
        <>
          <Text
            variant="small"
            tone="danger"
          >{`Stopped at ${Math.round(phase.progress * 100)}%`}</Text>
          <Banner
            tone="danger"
            title={PHOTO.uploadFailedTitle}
            message={PHOTO.uploadFailedMessage}
          />
        </>
      );
      footer = (
        <>
          <Button label={PHOTO.tryAgain} onPress={() => void upload(phase.picked)} />
          {choosePhoto()}
        </>
      );
      break;
    case 'reading':
      after = (
        <>
          <Stages upTo="reading" />
          {phase.long ? (
            <>
              <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
                {PHOTO.longReading}
              </Text>
              <Button
                label={PHOTO.leave}
                variant="tertiary"
                onPress={() => router.replace('/ai')}
              />
            </>
          ) : null}
        </>
      );
      footer = <Button label={PHOTO.reading} loading onPress={() => undefined} />;
      break;
    case 'reading_failed':
      after = (
        <Banner
          tone="danger"
          title={PHOTO.readingFailedTitle}
          message={phase.errorText ?? PHOTO.readingFailedMessage}
        />
      );
      footer = (
        <Button
          label={PHOTO.tryAgain}
          onPress={() => void read(phase.picked, phase.fileId, phase.accept)}
        />
      );
      break;
  }

  const capLine =
    phase.k === 'refused' || phase.k === 'reading' ? null : (
      <Text variant="caption" tone="tertiary">
        {PHOTO.caption}
      </Text>
    );

  return (
    <TaskScreen
      title={PHOTO.title}
      lede={PHOTO.lede}
      progress={{ step: 1, total: 3, label: PHOTO.step }}
      onBack={onBack}
      appBarActions={[{ icon: CircleHelp, label: PHOTO.help, onPress: () => setHelp(true) }]}
      banner={banner}
      footerEdge
      footer={
        <View style={styles.footer}>
          {footer}
          {capLine}
        </View>
      }
    >
      <Shot phase={phase} />
      {after}
      {tips ? (
        <View>
          <ListRow title={PHOTO.tips[0]} icon={DoorOpen} />
          <ListRow title={PHOTO.tips[1]} icon={Sun} />
          <ListRow title={PHOTO.tips[2]} icon={Users} />
        </View>
      ) : null}

      <AIConsentSheet {...consent.sheet} />
      <BottomSheet
        visible={prePrompt}
        onClose={() => setPrePrompt(false)}
        title={PHOTO.preTitle}
        footer={
          <View style={styles.footer}>
            <Button
              label={PHOTO.preContinue}
              onPress={() => {
                setPrePrompt(false);
                void pickFrom('camera');
              }}
            />
            <Button label={PHOTO.notNow} variant="tertiary" onPress={() => setPrePrompt(false)} />
          </View>
        }
      >
        <Text variant="title2">{PHOTO.preHeadline}</Text>
        <Text variant="body" tone="secondary">
          {PHOTO.preBody}
        </Text>
      </BottomSheet>
      <BottomSheet
        visible={help}
        onClose={() => setHelp(false)}
        title={PHOTO.help}
        footer={<Button label={PHOTO.done} variant="secondary" onPress={() => setHelp(false)} />}
      >
        {PHOTO.helpItems.map((t) => (
          <View key={t} style={styles.helpItem} accessible accessibilityLabel={t}>
            <View style={styles.helpBox} />
            <Text variant="caption">{t}</Text>
          </View>
        ))}
        <Text variant="caption" tone="tertiary">
          {PHOTO.helpNote}
        </Text>
      </BottomSheet>
      <Dialog
        visible={stopAsk}
        title={PHOTO.stopTitle}
        body={PHOTO.stopBody}
        confirmLabel={PHOTO.keepUploading}
        cancelLabel={PHOTO.stop}
        onConfirm={() => setStopAsk(false)}
        onCancel={() => void stopUpload()}
      />
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  shot: {
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    padding: space[16],
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
  center: { textAlign: 'center' },
  stages: { gap: space[8] },
  stage: { flexDirection: 'row', alignItems: 'center', gap: space[8], minHeight: size.target },
  footer: { gap: space[8] },
  helpItem: { flexDirection: 'row', alignItems: 'center', gap: space[12], minHeight: size.target },
  helpBox: {
    width: size.target,
    height: size.target,
    borderRadius: radius.ctl,
    backgroundColor: color.bgSunken,
  },
});
