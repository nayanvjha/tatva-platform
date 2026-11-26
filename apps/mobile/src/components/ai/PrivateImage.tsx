import { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { reportImageDrawn, reportImageFailure } from '@/lib/private-image-report';
import { usePrivateLink } from '@/lib/private-link';
import { space } from '@/theme';

/** RR-1: one quiet retry with a fresh link before the member sees "did not load". */
const AUTO_RETRY_DELAY_MS = 800;

/**
 * One of the member's own private images by file id (an `ai_input` photo or an `ai_output`
 * variation), from the owner's short-lived link (`GET /files/{id}/link`, LIVE-03), loaded with no
 * Authorization header. Nothing is cached to a public image network.
 *
 * RR-1 (root cause of "This picture did not load."): the `<Image>` used to mount before its address
 * existed. React Native turns a missing source into a source with no URI and still asks the native
 * loader for it, which fails and fires `onError`; that late error marked the picture failed and
 * unmounted it, sometimes before the real address was even requested. Now the `<Image>` mounts only
 * with a real address, is keyed by that address (an error from an older address cannot land), and
 * a failure gets one quiet retry with a fresh link before the note shows. Every failure is reported
 * to the API (`POST /files/{id}/render-report`) so device failures are visible.
 *
 * ARD 04B: with `states`, a loading ground shows until the picture arrives, and on an error a note
 * with a retry button (`ws.canvas.image_failed`, `ws.canvas.image_retry`). Without `states` only
 * the picture renders.
 */
export function PrivateImage({
  fileId,
  variant = 'display',
  style,
  label,
  states,
  resizeMode,
  onSize,
}: {
  fileId: string;
  variant?: 'display' | 'thumb';
  style: StyleProp<ImageStyle>;
  label: string;
  /** Loading and error states with these words; the ground colour comes from `style`. */
  states?: { failed: string; retry: string };
  resizeMode?: 'contain' | 'cover';
  /** The picture's own size once it has loaded (the canvas uses it for the compare frame). */
  onSize?: (width: number, height: number) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  // Per picture: whether the quiet retry has been used, and the outcome for one address.
  const [shown, setShown] = useState(`${fileId}:${variant}`);
  const [autoRetried, setAutoRetried] = useState(false);
  const [outcome, setOutcome] = useState<{ url: string; phase: 'ready' | 'failed' } | null>(null);
  if (shown !== `${fileId}:${variant}`) {
    setShown(`${fileId}:${variant}`);
    setAutoRetried(false);
    setOutcome(null);
    setAttempt(0);
  }
  const link = usePrivateLink(fileId, variant, attempt);
  const url = link.url;
  const phase: 'loading' | 'ready' | 'failed' = link.failed
    ? 'failed'
    : !url
      ? 'loading'
      : outcome?.url === url
        ? outcome.phase
        : 'loading';

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // When this address started loading, for the drawn report's duration.
  const started = useRef<{ url: string; at: number } | null>(null);
  useEffect(() => {
    if (url) started.current = { url, at: Date.now() };
  }, [url]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const reportedLinkFailure = useRef<string | null>(null);
  useEffect(() => {
    const key = `${fileId}:${variant}:${attempt}`;
    if (link.failed && reportedLinkFailure.current !== key) {
      reportedLinkFailure.current = key;
      reportImageFailure(fileId, { variant, stage: 'link_failed', attempt });
    }
  }, [link.failed, fileId, variant, attempt]);

  const image = url ? (
    <Image
      key={url}
      source={{ uri: url }}
      style={states ? StyleSheet.absoluteFill : style}
      resizeMode={resizeMode}
      accessible
      accessibilityLabel={label}
      accessibilityIgnoresInvertColors
      onLoad={(e) => {
        setOutcome({ url, phase: 'ready' });
        const src = e.nativeEvent?.source;
        reportImageDrawn(fileId, variant, {
          attempt,
          ...(started.current?.url === url ? { durationMs: Date.now() - started.current.at } : {}),
          ...(src?.width && src.height ? { width: src.width, height: src.height } : {}),
        });
        if (onSize && src?.width && src.height) onSize(src.width, src.height);
      }}
      onError={(e) => {
        const native = e.nativeEvent as { error?: string; responseCode?: number } | undefined;
        const retrying = !autoRetried;
        reportImageFailure(fileId, {
          variant,
          stage: retrying ? 'load_error' : 'retry_exhausted',
          attempt,
          ...(native?.responseCode ? { httpStatus: native.responseCode } : {}),
          ...(native?.error ? { error: String(native.error) } : {}),
        });
        if (retrying) {
          setAutoRetried(true);
          timer.current = setTimeout(() => setAttempt((a) => a + 1), AUTO_RETRY_DELAY_MS);
          return;
        }
        setOutcome({ url, phase: 'failed' });
      }}
    />
  ) : null;

  if (!states) return image ?? <View style={style} />;
  return (
    <View style={style} testID="private-image">
      {phase === 'failed' ? null : image}
      {phase === 'loading' ? (
        <View style={s.cover} testID="private-image-loading" accessibilityElementsHidden />
      ) : null}
      {phase === 'failed' ? (
        <View style={s.failed} testID="private-image-failed">
          <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
            {states.failed}
          </Text>
          <Button
            label={states.retry}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => {
              setOutcome(null);
              setAttempt((a) => a + 1);
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  failed: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    padding: space[16],
  },
});
