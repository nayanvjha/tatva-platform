import type { ImageCrop } from '@tatva/contracts';
import type { IconName } from '@tatva/icons/native';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, View, type DimensionValue } from 'react-native';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { IconButton } from '../IconButton';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';

export type CropAspect = ImageCrop['aspect'];
export type Nudge = 'up' | 'down' | 'left' | 'right';

const ASPECT: Record<CropAspect, number> = { '4:3': 4 / 3, '1:1': 1 };
const ASPECTS: readonly CropAspect[] = ['4:3', '1:1'];
/** One nudge moves the crop by this share of the photo. */
export const NUDGE_STEP = 0.05;
const round = (n: number) => Math.round(n * 10_000) / 10_000;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The largest crop of `aspect` inside a photo whose width over height is `ratio`, centred, or
 * placed where `from` was when it had the same shape. Normalised 0 to 1 as the contract asks.
 */
export function cropFor(aspect: CropAspect, ratio: number, from?: ImageCrop | null): ImageCrop {
  const a = ASPECT[aspect];
  const w = a <= ratio ? round(a / ratio) : 1;
  const h = a <= ratio ? 1 : round(ratio / a);
  const same = from && from.aspect === aspect;
  const x = same ? clamp(from.x, 0, 1 - w) : (1 - w) / 2;
  const y = same ? clamp(from.y, 0, 1 - h) : (1 - h) / 2;
  return { x: round(x), y: round(y), w, h, aspect };
}

/** Moves the crop one step, never past the photo's edge. */
export function nudgeCrop(c: ImageCrop, dir: Nudge): ImageCrop {
  const dx = dir === 'left' ? -NUDGE_STEP : dir === 'right' ? NUDGE_STEP : 0;
  const dy = dir === 'up' ? -NUDGE_STEP : dir === 'down' ? NUDGE_STEP : 0;
  return {
    ...c,
    x: round(clamp(c.x + dx, 0, round(1 - c.w))),
    y: round(clamp(c.y + dy, 0, round(1 - c.h))),
  };
}

/** Whether the crop can move that way at all. */
export function canNudge(c: ImageCrop, dir: Nudge): boolean {
  if (dir === 'left') return c.x > 0;
  if (dir === 'right') return c.x + c.w < 1 - 1e-6;
  if (dir === 'up') return c.y > 0;
  return c.y + c.h < 1 - 1e-6;
}

const NUDGES: { dir: Nudge; label: string; icon: IconName }[] = [
  { dir: 'left', label: 'Move crop left', icon: 'arrow-left' },
  { dir: 'up', label: 'Move crop up', icon: 'arrow-up' },
  { dir: 'down', label: 'Move crop down', icon: 'arrow-down' },
  { dir: 'right', label: 'Move crop right', icon: 'arrow-right' },
];

const pct = (n: number) => `${n * 100}%` as DimensionValue;

/**
 * P-14 Crop (pro-portfolio "P-14 / Crop", local part x-crop): the dark crop stage with the photo
 * and the crop frame, two shapes as Radios and four nudge buttons, so nothing needs a gesture.
 * No filters, stickers or colour editing. The original is always kept; the crop is a rectangle.
 */
export function CropSheet({
  visible,
  position,
  uri,
  crop,
  saving = false,
  onSave,
  onClose,
  title,
  areaLabel,
  saveLabel = 'Save crop',
  aspects = ASPECTS,
  photoRatio,
}: {
  visible: boolean;
  /** 1-based place of the photo, for the title "Crop photo 2". */
  position: number;
  uri: string | null;
  crop: ImageCrop | null;
  saving?: boolean;
  onSave: (crop: ImageCrop) => void;
  onClose: () => void;
  /** MVP-T5: the profile photo's own title and crop-area label instead of "Crop photo 2". */
  title?: string;
  areaLabel?: string;
  saveLabel?: string;
  /** The shapes offered; with one there is no shape choice (the profile photo is square). */
  aspects?: readonly CropAspect[];
  /** The photo's width over height when the caller already knows it, so it is not measured. */
  photoRatio?: number;
}) {
  const first = crop?.aspect ?? aspects[0] ?? '4:3';
  // The photo's own shape; 4:3 until the size is known (phone photos are mostly 4:3).
  const [ratio, setRatio] = useState(photoRatio ?? 4 / 3);
  const [draft, setDraft] = useState<ImageCrop>(() => cropFor(first, photoRatio ?? 4 / 3, crop));
  const [open, setOpen] = useState(false);
  if (visible !== open) {
    setOpen(visible);
    if (visible) {
      const r = photoRatio ?? ratio;
      if (photoRatio) setRatio(photoRatio);
      setDraft(cropFor(first, r, crop));
    }
  }
  useEffect(() => {
    if (!visible || !uri || photoRatio || typeof Image.getSize !== 'function') return;
    let active = true;
    try {
      Image.getSize(
        uri,
        (w, h) => {
          if (!active || !w || !h) return;
          setRatio(w / h);
          setDraft((d) => cropFor(d.aspect, w / h, d));
        },
        () => undefined,
      );
    } catch {
      // The size stays 4:3; the crop is still valid, only less exact.
    }
    return () => {
      active = false;
    };
  }, [visible, uri, photoRatio]);

  const wide = ratio >= 1;
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title ?? `Crop photo ${position}`}
      dismissible={!saving}
      footer={
        <View style={styles.footer}>
          <Button
            label={saveLabel}
            size="md"
            loading={saving}
            loadingLabel="Saving"
            onPress={() => onSave(draft)}
          />
          <Button label="Cancel" variant="tertiary" size="md" disabled={saving} onPress={onClose} />
        </View>
      }
    >
      <View
        style={styles.stage}
        accessibilityLabel={areaLabel ?? `Photo ${position}, crop area`}
        accessible
      >
        <View style={[wide ? styles.fullWidth : styles.fullHeight, { aspectRatio: ratio }]}>
          {uri ? (
            <Image
              source={{ uri }}
              resizeMode="stretch"
              style={StyleSheet.absoluteFill}
              accessibilityIgnoresInvertColors
            />
          ) : null}
          <View style={[styles.shade, { left: 0, right: 0, top: 0, height: pct(draft.y) }]} />
          <View
            style={[styles.shade, { left: 0, right: 0, top: pct(draft.y + draft.h), bottom: 0 }]}
          />
          <View
            style={[
              styles.shade,
              { left: 0, width: pct(draft.x), top: pct(draft.y), height: pct(draft.h) },
            ]}
          />
          <View
            style={[
              styles.shade,
              {
                left: pct(draft.x + draft.w),
                right: 0,
                top: pct(draft.y),
                height: pct(draft.h),
              },
            ]}
          />
          <View
            testID="crop-frame"
            style={[
              styles.frame,
              {
                left: pct(draft.x),
                top: pct(draft.y),
                width: pct(draft.w),
                height: pct(draft.h),
              },
            ]}
          />
        </View>
      </View>
      {aspects.length > 1 ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Shape" style={styles.shapes}>
          {aspects.map((a) => (
            <Radio
              key={a}
              label={a}
              selected={draft.aspect === a}
              onSelect={() => setDraft(cropFor(a, ratio, draft))}
            />
          ))}
        </View>
      ) : null}
      <View style={styles.nudges}>
        {NUDGES.map((n) => (
          <IconButton
            key={n.dir}
            icon={n.icon}
            label={n.label}
            disabled={!canNudge(draft, n.dir)}
            onPress={() => setDraft((d) => nudgeCrop(d, n.dir))}
          />
        ))}
      </View>
      <Text variant="caption" tone="secondary">
        The original photo is always kept.
      </Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  stage: {
    width: '100%',
    maxWidth: space[80] * 3 + space[40],
    aspectRatio: 1,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.tile,
    overflow: 'hidden',
    backgroundColor: color.viewerBg,
  },
  fullWidth: { width: '100%' },
  fullHeight: { height: '100%' },
  shade: { position: 'absolute', backgroundColor: color.scrim },
  frame: {
    position: 'absolute',
    borderWidth: space[2],
    borderColor: color.viewerText,
  },
  shapes: { flexDirection: 'row', justifyContent: 'center', gap: space[24] },
  nudges: { flexDirection: 'row', justifyContent: 'center', gap: space[8] },
  footer: { gap: space[8] },
});
