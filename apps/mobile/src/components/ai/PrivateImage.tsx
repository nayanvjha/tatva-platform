import { useEffect, useState } from 'react';
import { Image, StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { API_BASE_URL } from '@/lib/config';
import { sessionStore } from '@/lib/session/store';
import { space } from '@/theme';

/**
 * One of the member's own private images by file id (an `ai_input` photo or an `ai_output`
 * variation), through `GET /files/{id}`, the owner's short-lived private link, as the owner view of
 * a document photo does. Nothing is cached to a public image network.
 *
 * ARD 04B: with `states`, the image also shows a loading ground until it arrives, and on an error a
 * note with a retry button (the canvas, `ws.canvas.image_failed` and `ws.canvas.image_retry`).
 * Without `states` it renders exactly as before.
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
  const [token, setToken] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    let active = true;
    sessionStore
      .get()
      .then((t) => active && setToken(t))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const [shown, setShown] = useState(`${fileId}:${variant}`);
  if (shown !== `${fileId}:${variant}`) {
    setShown(`${fileId}:${variant}`);
    setPhase('loading');
  }

  const image = (
    <Image
      key={states ? `${fileId}:${attempt}` : undefined}
      source={
        token
          ? {
              uri: `${API_BASE_URL}/files/${fileId}?variant=${variant}${attempt ? `&r=${attempt}` : ''}`,
              headers: { Authorization: `Bearer ${token}` },
            }
          : undefined
      }
      style={states ? StyleSheet.absoluteFill : style}
      resizeMode={resizeMode}
      accessible
      accessibilityLabel={label}
      accessibilityIgnoresInvertColors
      onLoad={
        states || onSize
          ? (e) => {
              setPhase('ready');
              const src = e.nativeEvent?.source;
              if (onSize && src?.width && src.height) onSize(src.width, src.height);
            }
          : undefined
      }
      onError={states ? () => setPhase('failed') : undefined}
    />
  );
  if (!states) return image;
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
              setPhase('loading');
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
