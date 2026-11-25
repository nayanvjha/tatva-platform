import { useState } from 'react';
import { Image, StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { usePrivateLink } from '@/lib/private-link';
import { space } from '@/theme';

/**
 * One of the member's own private images by file id (an `ai_input` photo or an `ai_output`
 * variation), from the owner's short-lived signed link (`GET /files/{id}/link`, LIVE-03), loaded
 * directly with no Authorization header and no redirect. Nothing is cached to a public image
 * network.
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
  const [attempt, setAttempt] = useState(0);
  const [imagePhase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const link = usePrivateLink(fileId, variant, attempt);
  // A link the server refused is a failure like a picture that did not load.
  const phase = link.failed ? 'failed' : imagePhase;
  const [shown, setShown] = useState(`${fileId}:${variant}`);
  if (shown !== `${fileId}:${variant}`) {
    setShown(`${fileId}:${variant}`);
    setPhase('loading');
  }

  const image = (
    <Image
      key={states ? `${fileId}:${attempt}` : undefined}
      source={link.url ? { uri: link.url } : undefined}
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
