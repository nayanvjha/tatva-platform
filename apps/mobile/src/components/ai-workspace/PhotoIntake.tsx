/*
 * 02-SCREEN-SPECS.md section 3.1 "Photo" and the canvas empty state (section 4.1) on the phone:
 * RR-2 "Upload room photo" and "Take a photo" (the AI room photo pickers in `lib/room-photo.ts`), the
 * four bundled sample rooms, a real upload percentage with Cancel, the offline queue, the photo
 * check with one retry, the warnings with "Use it anyway" or "Choose another photo", and the
 * refusal lines. The steps live in `lib/photo-intake.ts`, shared with the room photo screen (AI-02).
 * Consent comes first: the host passes `withConsent`, so no permission prompt or picker opens before
 * the member has agreed (TB2.4 rule).
 */

import { Camera, Images } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { PHOTO, type PhotoResult } from '@/components/ai/room-copy';
import { aiApi } from '@/lib/ai';
import { useIsOffline } from '@/lib/connection';
import { intakePhoto, intakeStart, sampleAsPicked, type SavedRoom } from '@/lib/photo-intake';
import { pickRoomPhoto } from '@/lib/room-photo';
import type { PickedImage } from '@/lib/upload';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { WORKSPACE_SAMPLES, sampleFallbackUrl, sampleLabel, type WorkspaceSample } from './samples';
import { t, type WsKey } from './workspace-copy';
import { WsButton, WsNote, WsText } from './ws-kit';

export type IntakeState =
  | { k: 'idle' }
  | { k: 'queued'; picked: PickedImage }
  | { k: 'uploading'; percent: number }
  | { k: 'checking' }
  | { k: 'warn'; room: SavedRoom; warning: PhotoResult }
  | { k: 'saving' }
  | { k: 'refused'; text: string }
  | { k: 'denied'; source: 'camera' | 'library' }
  | { k: 'error'; text: string };

const WARN_KEYS: Partial<Record<PhotoResult, WsKey>> = {
  too_dark: 'ws.photo.warn_too_dark',
  blurred: 'ws.photo.warn_blurred',
  too_close: 'ws.photo.warn_too_close',
};
const refusalText = (r: PhotoResult) => {
  const key = `ws.err.ai_photo_refused_${r}`;
  return key in WARN_KEYS ? t('ws.err.ai_photo_unclear') : t(key as WsKey);
};

/** The intake steps as state. `onReady` gets the saved room's id (the project's source). */
export function usePhotoIntake(
  /** Gets the saved room's id; answers an error line when the next step failed. */
  onReady: (setId: string) => Promise<string | void> | string | void,
  /** RR-2: back to the start once `onReady` succeeded (the home screen stays mounted under the project). */
  opts: { idleAfterReady?: boolean } = {},
) {
  const idleAfterReady = opts.idleAfterReady ?? false;
  const offline = useIsOffline();
  const [state, setState] = useState<IntakeState>({ k: 'idle' });
  const ctrl = useRef<AbortController | null>(null);
  const created = useRef<string | null>(null);
  const ready = useRef(onReady);
  useEffect(() => {
    ready.current = onReady;
  });
  useEffect(() => () => ctrl.current?.abort(), []);
  const handOn = useCallback(
    async (setId: string) => {
      const problem = await ready.current(setId);
      if (problem) setState({ k: 'error', text: problem });
      else if (idleAfterReady) setState({ k: 'idle' });
    },
    [idleAfterReady],
  );

  const upload = useCallback(
    async (picked: PickedImage, sample?: WorkspaceSample) => {
      ctrl.current?.abort();
      const cc = new AbortController();
      ctrl.current = cc;
      created.current = null;
      setState({ k: 'uploading', percent: 0 });
      let out = await intakePhoto(picked, {
        signal: cc.signal,
        onCreated: (id) => {
          created.current = id;
        },
        onProgress: (p) => setState({ k: 'uploading', percent: Math.round(p * 100) }),
        onChecking: () => setState({ k: 'checking' }),
      });
      // A bundled sample the manipulator could not read: the same file from the web host, once.
      if (out.kind === 'failed' && out.progress === 0 && sample && !cc.signal.aborted) {
        const url = sampleFallbackUrl(sample.file);
        if (url) {
          try {
            const again = await sampleAsPicked(sample.asset, sample.file, url, true);
            out = await intakePhoto(again, {
              signal: cc.signal,
              onCreated: (id) => {
                created.current = id;
              },
              onProgress: (p) => setState({ k: 'uploading', percent: Math.round(p * 100) }),
              onChecking: () => setState({ k: 'checking' }),
            });
          } catch {
            // Keep the first failure.
          }
        }
      }
      if (cc.signal.aborted || out.kind === 'aborted') return;
      switch (out.kind) {
        case 'refused':
          return setState({ k: 'refused', text: refusalText(out.reason) });
        case 'failed':
          return setState({ k: 'error', text: t('ws.err.network') });
        case 'saved':
          setState({ k: 'saving' });
          return handOn(out.room.setId);
        case 'checked':
          if (!out.room) return setState({ k: 'error', text: t('ws.err.unknown') });
          if (out.result !== 'good')
            return setState({ k: 'warn', room: out.room, warning: out.result });
          setState({ k: 'saving' });
          return handOn(out.room.setId);
      }
    },
    [handOn],
  );

  const start = useCallback(
    (picked: PickedImage, sample?: WorkspaceSample) => {
      const next = intakeStart(picked, offline);
      if (next.kind === 'refused')
        return setState({ k: 'refused', text: refusalText(next.reason) });
      if (next.kind === 'queued') return setState({ k: 'queued', picked });
      void upload(picked, sample);
    },
    [offline, upload],
  );

  // Back online: a photo the member already chose uploads now.
  useEffect(() => {
    if (offline || state.k !== 'queued') return;
    const picked = state.picked;
    const id = setTimeout(() => void upload(picked), 0);
    return () => clearTimeout(id);
  }, [offline, state, upload]);

  const pick = useCallback(
    async (source: 'camera' | 'library') => {
      const got = await pickRoomPhoto(source);
      if (got === 'denied') return setState({ k: 'denied', source });
      if (got) start(got);
    },
    [start],
  );

  const sample = useCallback(
    async (s: WorkspaceSample) => {
      try {
        start(await sampleAsPicked(s.asset, s.file, sampleFallbackUrl(s.file)), s);
      } catch {
        setState({ k: 'error', text: t('ws.err.network') });
      }
    },
    [start],
  );

  const accept = useCallback(() => {
    if (state.k !== 'warn') return;
    const setId = state.room.setId;
    setState({ k: 'saving' });
    void handOn(setId);
  }, [state, handOn]);

  const cancel = useCallback(() => {
    ctrl.current?.abort();
    const id = created.current;
    created.current = null;
    setState({ k: 'idle' });
    if (id) void aiApi.removeFile(id).catch(() => undefined);
  }, []);

  const fail = useCallback((text: string) => setState({ k: 'error', text }), []);

  return { state, start, pick, sample, accept, cancel, fail };
}

export type Intake = ReturnType<typeof usePhotoIntake>;

/** The four sample rooms as a horizontal row of labelled tiles. */
export function SampleRooms({
  onPick,
  disabled,
  title = t('ws.home.samples_title'),
}: {
  onPick: (s: WorkspaceSample) => void;
  disabled: boolean;
  /** RR-2: the start screen says "Try an example". */
  title?: string;
}) {
  return (
    <View style={s.samples}>
      <WsText variant="label">{title}</WsText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.row}>
        {WORKSPACE_SAMPLES.map((sm) => (
          <Pressable
            key={sm.file}
            testID={`ws-sample-${sm.file}`}
            accessibilityRole="button"
            accessibilityLabel={sampleLabel(sm)}
            accessibilityState={{ disabled }}
            onPress={disabled ? undefined : () => onPick(sm)}
            style={s.sample}
          >
            <Image
              source={sm.asset}
              style={s.sampleImage}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
            />
            <WsText variant="caption">{sampleLabel(sm)}</WsText>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * RR-2: the simple start while there is no photo: "Let's redesign your space", "Upload room photo"
 * (the photo library) and "Take a photo" on the first screen, then "Try an example" with the sample
 * rooms. Used on the workspace home (`page`, the large headline) and on the empty canvas of a new
 * design. Every button goes through the host's consent step first.
 */
export function PhotoIntake({
  intake,
  disabled,
  withConsent,
  page = false,
}: {
  intake: Intake;
  disabled: boolean;
  withConsent: (run: () => void) => void;
  /** The first screen of Room redesign: the headline in the large size. */
  page?: boolean;
}) {
  const st = intake.state;
  const busy = st.k === 'uploading' || st.k === 'checking' || st.k === 'saving';
  if (busy || st.k === 'queued') return <IntakeStatus intake={intake} />;
  return (
    <View style={s.empty} testID="ws-intake">
      <WsText variant={page ? 'display' : 'title2'} header>
        {t('ws.start.title')}
      </WsText>
      <WsText variant="body" tone="secondary">
        {t('ws.start.body')}
      </WsText>
      <IntakeStatus intake={intake} />
      <View style={s.stack}>
        <WsButton
          testID="ws-upload"
          label={t('ws.start.upload')}
          icon={Images}
          disabled={disabled}
          onPress={() => withConsent(() => void intake.pick('library'))}
        />
        <WsButton
          testID="ws-camera"
          label={t('ws.start.camera')}
          icon={Camera}
          variant="secondary"
          disabled={disabled}
          onPress={() => withConsent(() => void intake.pick('camera'))}
        />
      </View>
      <SampleRooms
        title={t('ws.start.examples')}
        disabled={disabled}
        onPick={(sm) => withConsent(() => void intake.sample(sm))}
      />
    </View>
  );
}

/** The progress, check, warning and refusal lines for any intake state. */
export function IntakeStatus({ intake }: { intake: Intake }) {
  const st = intake.state;
  switch (st.k) {
    case 'uploading':
      return (
        <View style={s.status} testID="ws-intake-uploading">
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={t('ws.photo.uploading', { percent: st.percent })}
            accessibilityValue={{ min: 0, max: 100, now: st.percent }}
            style={s.track}
          >
            <View style={[s.fill, { width: `${st.percent}%` }]} />
          </View>
          <WsText variant="small" live>
            {t('ws.photo.uploading', { percent: st.percent })}
          </WsText>
          <WsButton label={t('ws.photo.cancel')} variant="tertiary" small onPress={intake.cancel} />
        </View>
      );
    case 'queued':
      return (
        <View style={s.status} testID="ws-intake-queued">
          <WsNote title={t('ws.state.offline')} />
          <WsButton label={t('ws.photo.cancel')} variant="tertiary" small onPress={intake.cancel} />
        </View>
      );
    case 'checking':
    case 'saving':
      return (
        <View style={s.status} testID="ws-intake-checking">
          <WsText variant="small" live>
            {t('ws.photo.checking')}
          </WsText>
        </View>
      );
    case 'warn':
      return (
        <View style={s.status} testID="ws-intake-warn">
          <WsNote
            title={t(WARN_KEYS[st.warning] ?? 'ws.photo.warn_too_dark')}
            body={st.room.lowResolution ? t('ws.photo.warn_low_resolution') : null}
          />
          <View style={s.buttons}>
            <WsButton label={t('ws.photo.warn_keep')} small onPress={intake.accept} />
            <WsButton
              label={t('ws.photo.warn_replace')}
              variant="secondary"
              small
              onPress={intake.cancel}
            />
          </View>
        </View>
      );
    case 'refused':
    case 'error':
      return <WsNote tone="danger" title={st.text} testID="ws-intake-refused" />;
    case 'denied':
      // The room photo screen's own words for a refused permission (AI-02 copy).
      return (
        <WsNote
          tone="danger"
          title={st.source === 'camera' ? PHOTO.cameraDenied : PHOTO.photosDenied}
        />
      );
    default:
      return null;
  }
}

const s = StyleSheet.create({
  empty: { gap: space[12] },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  stack: { gap: space[8] },
  samples: { gap: space[8] },
  row: { gap: space[8] },
  sample: { width: space[80] + space[16], gap: space[4] },
  sampleImage: {
    width: space[80] + space[16],
    height: space[64] + space[8],
    borderRadius: radius.tile,
    backgroundColor: c.bgSunken,
  },
  status: { gap: space[8] },
  track: {
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: c.borderSubtle,
    overflow: 'hidden',
    minWidth: size.target * 4,
  },
  fill: { height: '100%', backgroundColor: c.actionPrimary },
});
