import type { ImageCrop, PortfolioProjectOwn } from '@tatva/contracts';
import { Ellipsis, Image as ImageIcon, ImageOff } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, elevation, radius, size, space } from '@/theme';
import { STATUS, StatusPill } from './Display';
import { IconButton } from './IconButton';
import { CroppedImage } from './ImageGrid';
import { Text } from './Text';

/** The one status an owner card shows (pro-portfolio PILL, P-13). */
export type OwnerCardStatus =
  'draft' | 'published' | 'published_not_public' | 'hidden' | 'held_for_review' | 'removed';

/**
 * The card status from the owner list item: Removed by Tatva first (the project is then
 * `hidden`), then held, then a published project that homeowners cannot see yet.
 */
export function ownerCardStatus(
  p: Pick<PortfolioProjectOwn, 'status' | 'moderation_hidden' | 'public'>,
): OwnerCardStatus {
  if (p.moderation_hidden) return 'removed';
  if (p.status === 'published' && !p.public) return 'published_not_public';
  return p.status;
}

/** "Kitchen · Sector 56 · 2026": the parts that exist, in order (pro-portfolio card meta, F8). */
export const cardMeta = (...parts: (string | number | null | undefined)[]) =>
  parts.filter((p) => p !== null && p !== undefined && p !== '').join(' · ');

const photos = (n: number) => (n === 1 ? '1 photo' : `${n} photos`);

export const HELD_LINE = "Our team is checking a photo in this project. We'll notify you.";
/** The reason clause waits for P14 reason categories (P6-N11, F6). */
export const REMOVED_LINE = 'Removed by Tatva.';

const COVER_ASPECT = 4 / 3;

function Cover({
  uri,
  crop,
  mark,
  children,
  onHeight,
}: {
  onHeight?: (h: number) => void;
  uri?: string | null;
  crop?: ImageCrop | null;
  /** Words on the subtle ground when there is no photo to show. */
  mark?: { icon: typeof ImageIcon; text?: string };
  children?: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const showImage = !!uri && !failed && !mark;
  const ground = mark ?? (showImage ? null : { icon: ImageIcon });
  return (
    <View
      style={[styles.cover, !showImage && styles.coverMark]}
      onLayout={onHeight ? (e) => onHeight(e.nativeEvent.layout.height) : undefined}
    >
      {showImage ? (
        <CroppedImage
          uri={uri}
          crop={crop}
          frameAspect={COVER_ASPECT}
          onError={() => setFailed(true)}
        />
      ) : null}
      {ground ? (
        <View style={styles.markBody}>
          <ground.icon
            size={size.iconLg}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textSecondary}
          />
          {ground.text ? (
            <Text variant="caption" tone="secondary">
              {ground.text}
            </Text>
          ) : null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

/**
 * PortfolioCard, owner variant (kit k-portcard--owner, pro-portfolio P-13): no container; a 4:3
 * cover with the one status pill over a raised chip; the title (title 2) with the 44 button
 * "More actions for {title}" in its row; the meta line; "{n} photos" with an optional
 * " · 1 photo held for review" or " · {m} being checked"; the held or removed line. A held
 * project's cover is the neutral "Photo held for review" mark and a project with no photo shows
 * "No photos yet" (A11Y-07). The card is one control "{title}, {status}, {n} photos"; the
 * overflow button and "Contact support" are separate controls.
 */
export function PortfolioCard({
  title,
  meta,
  photoCount,
  status,
  coverUri,
  coverCrop,
  extra,
  onPress,
  onMore,
  moreDisabled = false,
  onContactSupport,
}: {
  title: string;
  meta: string;
  photoCount: number;
  status: OwnerCardStatus;
  coverUri?: string | null;
  coverCrop?: ImageCrop | null;
  /** "1 photo held for review" or "2 being checked", after the count. */
  extra?: string | null;
  onPress: () => void;
  onMore: () => void;
  moreDisabled?: boolean;
  onContactSupport?: () => void;
}) {
  const pill = STATUS[`portfolio.${status}`]!;
  const [coverHeight, setCoverHeight] = useState(0);
  const noPhoto = photoCount === 0;
  const mark =
    status === 'held_for_review'
      ? { icon: ImageOff, text: 'Photo held for review' }
      : noPhoto
        ? { icon: ImageIcon, text: 'No photos yet' }
        : undefined;
  const count = `${photos(photoCount)}${extra ? ` · ${extra}` : ''}`;
  const line =
    status === 'held_for_review' ? HELD_LINE : status === 'removed' ? REMOVED_LINE : null;
  return (
    <View style={styles.owner}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${pill.label}, ${photos(photoCount)}`}
        onPress={onPress}
        style={({ pressed }) => [styles.ownerBody, pressed && styles.pressed]}
      >
        <Cover uri={coverUri} crop={coverCrop} mark={mark} onHeight={setCoverHeight}>
          <View style={styles.pillChip}>
            <StatusPill {...pill} />
          </View>
        </Cover>
        <View style={styles.head}>
          <Text variant="title2" style={styles.flex}>
            {title}
          </Text>
          <View style={styles.headSpace} />
        </View>
        <Text variant="small" tone="tertiary">
          {meta}
        </Text>
        <Text variant="caption" tone="secondary" style={styles.tabular}>
          {count}
        </Text>
      </Pressable>
      <View style={[styles.more, { top: coverHeight + space[4] }]} pointerEvents="box-none">
        <IconButton
          icon={Ellipsis}
          label={`More actions for ${title}`}
          iconSize={size.iconMd}
          disabled={moreDisabled}
          onPress={onMore}
        />
      </View>
      {line ? (
        <View style={styles.lineRow}>
          <Text variant="small">{line}</Text>
          {status === 'removed' && onContactSupport ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Contact support"
              onPress={onContactSupport}
              hitSlop={space[12]}
            >
              <Text variant="small" tone="link">
                Contact support
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/**
 * PortfolioCard, public variant (kit, minimal for P6): the card ground with cover, title, meta
 * and photo count; no pill and no counts of likes or views. A cover that fails shows the subtle
 * ground with the image icon in ink-2. The pressed and loading states and the H-32 use are
 * completed in P8.
 */
export function PublicPortfolioCard({
  title,
  meta,
  photoCount,
  coverUri,
  coverCrop,
  onPress,
}: {
  title: string;
  meta: string;
  photoCount: number;
  coverUri?: string | null;
  coverCrop?: ImageCrop | null;
  onPress?: () => void;
}) {
  const body = (
    <>
      <Cover uri={coverUri} crop={coverCrop} />
      <Text variant="title2" numberOfLines={2}>
        {title}
      </Text>
      <Text variant="small" tone="tertiary">
        {meta}
      </Text>
      <Text variant="caption" tone="secondary" style={styles.tabular}>
        {photos(photoCount)}
      </Text>
    </>
  );
  const name = `${title}, ${photos(photoCount)}`;
  if (!onPress)
    return (
      <View style={styles.card} accessible accessibilityLabel={name}>
        {body}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  owner: { gap: space[4], position: 'relative' },
  ownerBody: { gap: space[4] },
  pressed: { opacity: 0.85 },
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  cover: {
    width: '100%',
    aspectRatio: COVER_ASPECT,
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
    marginBottom: space[8],
  },
  coverMark: {
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  markBody: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[8] },
  pillChip: {
    position: 'absolute',
    top: space[8],
    left: space[8],
    padding: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    ...elevation.soft,
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  headSpace: { width: size.target - space[12] },
  /** The overflow sits in the title row: below the cover, 12 into the gutter like the kit. */
  more: { position: 'absolute', right: -space[12] },
  lineRow: { gap: space[4], alignItems: 'flex-start' },
  card: {
    gap: space[8],
    padding: space[20],
    borderRadius: radius.card,
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  cardPressed: { backgroundColor: color.bgSubtle },
});
