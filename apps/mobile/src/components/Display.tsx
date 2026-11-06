import {
  Archive,
  Ban,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  Clock,
  Eye,
  EyeOff,
  Flag,
  Loader,
  MessageCircleX,
  Pencil,
  ShieldAlert,
  ShieldCheck,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View, type ViewProps } from 'react-native';
import {
  color,
  elevation,
  FONT,
  radius,
  size,
  space,
  toneColor,
  typography,
  type Tone,
} from '@/theme';
import { Text } from './Text';

/** Card: surface with a hairline and soft shadow; never cards inside cards. */
export function Card({ children, style, ...rest }: ViewProps & { children: ReactNode }) {
  return (
    <View {...rest} style={[styles.card, style]}>
      {children}
    </View>
  );
}

/** Divider (06 §12.46), decorative by default. Inset starts at the text column (52). */
export function Divider({ inset = false }: { inset?: boolean }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={[styles.divider, inset && styles.dividerInset]}
    />
  );
}

/**
 * ListRow (06 §12.47, kit 40.32): the whole row is one control. Trailing slot holds a chevron
 * (navigation), a `value` (no chevron: it does not navigate), a Badge, or a Switch. Destructive
 * rows use the danger colour. A disabled row says why in the supporting line. `expanded` makes it
 * a disclosure row (A-18 notice sections): chevron down or up and the expanded state.
 */
export function ListRow({
  title,
  supporting,
  icon: Icon,
  onPress,
  trailing,
  value,
  badge,
  destructive = false,
  dense = false,
  disabled = false,
  disabledReason,
  expanded,
  accessibilityLabel,
  testID,
}: {
  title: string;
  supporting?: string;
  icon?: LucideIcon;
  onPress?: () => void;
  trailing?: ReactNode;
  value?: string;
  badge?: number;
  destructive?: boolean;
  dense?: boolean;
  disabled?: boolean;
  /** Why the row cannot be used, shown in the supporting line. */
  disabledReason?: string;
  expanded?: boolean;
  /** When the name says more than the text: "Help and support, opens the Tatva website". */
  accessibilityLabel?: string;
  testID?: string;
}) {
  const disclosure = expanded !== undefined;
  const ink = disabled
    ? color.textDisabled
    : destructive
      ? color.destructiveText
      : color.textPrimary;
  const sub = disabled && disabledReason ? disabledReason : supporting;
  const Chevron = disclosure ? (expanded ? ChevronUp : ChevronDown) : ChevronRight;
  const body = (
    <>
      {Icon ? (
        <View style={styles.rowIcon}>
          <Icon
            size={size.iconMd}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={disabled ? color.textDisabled : destructive ? ink : color.textSecondary}
          />
        </View>
      ) : null}
      <View style={styles.rowText}>
        <Text variant={dense ? 'small' : 'body'} style={{ color: ink }}>
          {title}
        </Text>
        {sub ? (
          <Text variant="small" tone="tertiary">
            {sub}
          </Text>
        ) : null}
      </View>
      {trailing ?? (
        <>
          {value ? (
            <Text variant="small" tone="tertiary">
              {value}
            </Text>
          ) : null}
          {badge ? <Badge count={badge} /> : null}
          {onPress && (!value || disclosure) ? (
            <Chevron
              size={dense ? size.iconSm : size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={disabled ? color.textDisabled : color.textTertiary}
            />
          ) : null}
        </>
      )}
    </>
  );
  const rowStyle = [styles.row, dense && styles.rowDense];
  const name = accessibilityLabel ?? [title, supporting, value].filter(Boolean).join(', ');
  if (!onPress)
    return (
      <View
        style={rowStyle}
        testID={testID}
        accessible={!!accessibilityLabel}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={disabled ? { disabled } : undefined}
      >
        {body}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={disabled ? disabledReason : undefined}
      accessibilityState={{ disabled, ...(disclosure ? { expanded } : {}) }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [...rowStyle, pressed && styles.rowPressed]}
    >
      {body}
    </Pressable>
  );
}

/** A disclosure section: a ListRow that shows or hides its content (A-18 notice sections). */
export function Disclosure({
  title,
  children,
  defaultExpanded = false,
}: {
  title: string;
  children: ReactNode;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <View>
      <ListRow title={title} expanded={expanded} onPress={() => setExpanded((e) => !e)} />
      {expanded ? <View style={styles.disclosureBody}>{children}</View> : null}
    </View>
  );
}

/**
 * Count badge (06 §12.20, kit Badge): 20 high, padding 8, caption 500, tabular. Bronze for
 * unread, neutral for queues. Hidden from assistive tech because the parent label carries it.
 */
export function Badge({
  count,
  tone = 'primary',
  cap = 99,
}: {
  count: number;
  tone?: 'primary' | 'neutral';
  /** Above this the badge reads "{cap}+": 99 on rows, 9 on the tab bar (51.12). */
  cap?: number;
}) {
  if (count <= 0) return null;
  const primary = tone === 'primary';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.badge, { backgroundColor: primary ? color.actionPrimary : color.neutralBg }]}
    >
      <Text
        variant="caption"
        style={[styles.badgeText, { color: primary ? color.textOnAction : color.neutralText }]}
      >
        {count > cap ? `${cap}+` : String(count)}
      </Text>
    </View>
  );
}

/**
 * VerifiedBadge (06 §12.21, kit): shield-check 16 in bronze and "Verified" small 500 in ink,
 * gap 8. Full: a 28 pill on the soft bronze fill (profile header). Compact: no pill (cards, rows).
 * Rendered only for verified professionals; never a score. `onPress` opens the facts (H-33).
 */
export function VerifiedBadge({
  compact = false,
  onPress,
}: {
  compact?: boolean;
  onPress?: () => void;
}) {
  const content = (
    <View style={[styles.verified, !compact && styles.verifiedPill]}>
      <ShieldCheck
        size={size.iconSm}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.verifiedIcon}
      />
      <Text variant="small" style={styles.verifiedText}>
        Verified
      </Text>
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Verified by Tatva. See what was checked"
      onPress={onPress}
      hitSlop={space[8]}
    >
      {content}
    </Pressable>
  );
}

/**
 * Status map (06 §3.6 as drawn on the content sheet, consultation removed). Labels are what the
 * owner or member sees; drafts for the content owner. Report states are seen by staff and the
 * reporting member only.
 */
export const STATUS: Record<string, { tone: Tone; icon: LucideIcon; label: string }> = {
  'verification.not_started': { tone: 'neutral', icon: CircleDashed, label: 'Not started' },
  'verification.pending': { tone: 'info', icon: Clock, label: 'In review' },
  'verification.needs_more': { tone: 'warning', icon: CircleAlert, label: 'Needs more from you' },
  'verification.verified': { tone: 'success', icon: ShieldCheck, label: 'Verified' },
  'verification.rejected': { tone: 'danger', icon: CircleX, label: 'Not approved' },
  'verification.suspended': { tone: 'danger', icon: Ban, label: 'Suspended' },
  'document.pending': { tone: 'info', icon: Clock, label: 'In review' },
  'document.accepted': { tone: 'success', icon: CircleCheck, label: 'Accepted' },
  'document.needs_new_copy': { tone: 'warning', icon: CircleAlert, label: 'Needs a new copy' },
  'document.rejected': { tone: 'danger', icon: CircleX, label: 'Not accepted' },
  'file.pending': { tone: 'info', icon: Loader, label: 'Checking' },
  'file.clean': { tone: 'success', icon: CircleCheck, label: 'Ready' },
  'file.blocked': { tone: 'danger', icon: ShieldAlert, label: 'Blocked' },
  'portfolio.draft': { tone: 'neutral', icon: Pencil, label: 'Draft' },
  'portfolio.published': { tone: 'success', icon: CircleCheck, label: 'Published' },
  /** Published by an owner who is not public yet (pro-portfolio PILL.pubnp, P-13 cards only). */
  'portfolio.published_not_public': {
    tone: 'success',
    icon: CircleCheck,
    label: 'Published (not public yet)',
  },
  'portfolio.hidden': { tone: 'neutral', icon: EyeOff, label: 'Hidden' },
  'portfolio.held_for_review': { tone: 'warning', icon: Clock, label: 'Held for review' },
  'portfolio.removed': { tone: 'danger', icon: CircleX, label: 'Removed' },
  'conversation.declined': { tone: 'neutral', icon: MessageCircleX, label: 'Declined' },
  'conversation.closed': { tone: 'neutral', icon: Archive, label: 'Closed' },
  'conversation.blocked': { tone: 'danger', icon: Ban, label: 'Blocked' },
  'report.open': { tone: 'warning', icon: Flag, label: 'Open' },
  'report.in_review': { tone: 'info', icon: Eye, label: 'In review' },
  'report.actioned': { tone: 'success', icon: CircleCheck, label: 'Actioned' },
  'report.dismissed': { tone: 'neutral', icon: CircleMinus, label: 'Dismissed' },
  'account.suspended': { tone: 'danger', icon: Ban, label: 'Suspended' },
  'account.deletion_pending': { tone: 'warning', icon: Clock, label: 'Deletion scheduled' },
  'data_request.cancelled': { tone: 'neutral', icon: CircleMinus, label: 'Cancelled' },
};

/**
 * StatusPill (06 §12.22, kit): tone fill, icon 16, gap 8, caption 500 label; non-interactive.
 * `iconOnly` is the 28 round form the header chip collapses to on narrow phones
 * (x-chipbtn--icon); the label then lives in the host's accessible name.
 */
export function StatusPill({
  tone,
  icon: Icon,
  label,
  iconOnly = false,
}: {
  tone: Tone;
  icon: LucideIcon;
  label: string;
  iconOnly?: boolean;
}) {
  const c = toneColor[tone];
  return (
    <View style={[styles.pill, iconOnly && styles.pillIcon, { backgroundColor: c.bg }]}>
      <Icon size={size.iconSm} strokeWidth={size.iconStroke} absoluteStrokeWidth color={c.text} />
      {iconOnly ? null : (
        <Text variant="caption" style={[styles.pillText, { color: c.text }]}>
          {label}
        </Text>
      )}
    </View>
  );
}

type AvatarSize = keyof typeof size.avatar;

/** Initials size per avatar size (kit k-avatar: 32 at 13, 40 at 14, 56 at 18, 96 at 30). */
const INITIALS: Record<AvatarSize, number> = {
  xs: 0,
  sm: typography.caption.fontSize,
  md: typography.small.fontSize,
  lg: typography.title3.fontSize,
  xl: space[24] + space[4] + space[2],
};

/**
 * Avatar (06 §12.23, kit): photo, or up to two initials on the neutral fill; falls back to
 * initials if the image fails. Avatar 24 (xs) never prints initials, which would fall below
 * caption 13 (QA-10): it is the photo or a neutral disc. `loading` shows a sunken circle.
 */
export function Avatar({
  name,
  uri,
  size: sz = 'md',
  loading = false,
}: {
  name: string;
  uri?: string | null;
  size?: AvatarSize;
  loading?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const d = size.avatar[sz];
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const frame = { width: d, height: d, borderRadius: radius.ctl };
  if (loading) {
    return (
      <View
        accessibilityLabel="Loading"
        accessibilityState={{ busy: true }}
        style={[frame, styles.avatarLoading]}
      />
    );
  }
  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={name}
        onError={() => setFailed(true)}
        style={[frame, styles.avatarImg]}
      />
    );
  }
  return (
    <View
      accessibilityLabel={name}
      accessibilityRole="image"
      style={[frame, styles.avatarInitials]}
    >
      {sz === 'xs' ? null : (
        <Text
          // Initials are a picture of the name, which the label reads out; they keep their size so
          // they stay inside the circle at the largest text sizes (TC14.5).
          allowFontScaling={false}
          style={[
            typography.label,
            styles.avatarText,
            { fontSize: INITIALS[sz], lineHeight: INITIALS[sz] + space[4] },
          ]}
        >
          {initials}
        </Text>
      )}
    </View>
  );
}

/** Tag (06 §12.17): static, neutral, never coloured. */
export function Tag({ label }: { label: string }) {
  return (
    <View style={styles.tag}>
      <Text variant="caption" tone="secondary" numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/**
 * SampleTag (first-open release, D-FO): marks a staging sample professional, their projects and
 * ideas, so nobody mistakes sample content for a real person. Never shown for real records.
 */
export function SampleTag() {
  return <Tag label="Sample" />;
}

/** Removable chip for applied filters. */
export function RemovableChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <View style={styles.chip}>
      <Text variant="label" tone="secondary">
        {label}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove filter: ${label}`}
        onPress={onRemove}
        hitSlop={space[12]}
      >
        <X
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textSecondary}
        />
      </Pressable>
    </View>
  );
}

/** FilterChip (06 §12.18): selected chips are bronze-filled. */
export function FilterChip({
  label,
  selected,
  onPress,
  single = false,
  testID,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  single?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole={single ? 'radio' : 'button'}
      accessibilityState={single ? { checked: selected } : { selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected && styles.chipOn,
        pressed && !selected && styles.chipPressed,
      ]}
    >
      <Text variant="label" style={{ color: selected ? color.selectedText : color.textSecondary }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Tabs (06 §12.45): 44 pt labels with a 2 pt bronze underline; not for app navigation. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.tabs}>
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(t.key)}
            style={styles.tab}
          >
            <Text variant="label" tone={active ? 'primary' : 'secondary'}>
              {t.label}
            </Text>
            <View style={[styles.tabLine, active && styles.tabLineOn]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space[16],
    gap: space[8],
    borderRadius: radius.card,
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    ...elevation.soft,
  },
  divider: { height: size.hairline, backgroundColor: color.borderSubtle },
  dividerInset: { marginLeft: size.dividerInset },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[8],
    minHeight: size.row,
  },
  rowDense: { minHeight: size.rowDense, paddingVertical: space[4] },
  rowPressed: { backgroundColor: color.bgSubtle },
  rowIcon: { width: space[40], alignItems: 'center' },
  rowText: { flex: 1, gap: space[2] },
  disclosureBody: { paddingBottom: space[12], gap: space[8] },
  badge: {
    minWidth: size.badge,
    minHeight: size.badge,
    borderRadius: radius.ctl,
    paddingHorizontal: space[8],
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  badgeText: { fontFamily: FONT.textMedium, fontVariant: ['tabular-nums'] },
  verified: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  verifiedPill: {
    minHeight: size.pill,
    paddingHorizontal: space[12],
    borderRadius: radius.ctl,
    backgroundColor: color.verifiedBg,
    alignSelf: 'flex-start',
  },
  verifiedText: { color: color.verifiedText, fontFamily: FONT.textMedium },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.pill,
    paddingHorizontal: space[12],
    paddingVertical: space[4],
    borderRadius: radius.ctl,
    alignSelf: 'flex-start',
  },
  pillIcon: {
    width: size.pill,
    paddingHorizontal: 0,
    justifyContent: 'center',
  },
  pillText: { fontFamily: FONT.textMedium, fontVariant: ['tabular-nums'] },
  avatarImg: { backgroundColor: color.bgSunken },
  avatarLoading: { backgroundColor: color.bgSunken },
  avatarInitials: {
    backgroundColor: color.neutralBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: color.textSecondary },
  tag: {
    minHeight: size.tag,
    paddingHorizontal: size.tagPadX,
    paddingVertical: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.neutralBg,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    minHeight: size.chip,
    // A11Y-36: short labels never make a target under 44 wide.
    minWidth: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  chipOn: { backgroundColor: color.selectedBg, borderColor: color.selectedBg },
  chipPressed: { borderColor: color.borderStrong },
  tabs: {
    flexDirection: 'row',
    gap: space[24],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  tab: { minHeight: size.target, justifyContent: 'center', gap: space[8] },
  tabLine: { height: size.indicator, backgroundColor: 'transparent' },
  tabLineOn: { backgroundColor: color.actionPrimary },
});
