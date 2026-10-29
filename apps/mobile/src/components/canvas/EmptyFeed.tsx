import { SearchX, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { IDEAS } from '@/components/ideas/copy';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { COPY, fmt } from './copy';

export type EmptyFeedVariant = 'empty' | 'end' | 'thin_supply' | 'error' | 'offline';
/** What `empty` means on each screen: a filter with no ideas, a first board, a guest, a new board. */
export type EmptyReason = 'no_results' | 'no_boards' | 'guest_boards' | 'empty_board';

/**
 * EmptyFeed: the designed edges of a feed or a board (prompts 60.1, 60.5, 60.8, 61.1, 61.2).
 * One frame per variant with the exact copy; nothing is padded with repeats, stock or AI
 * pictures. `onAction` is the main action of the variant (browse, create, sign in, try again),
 * `onSecondaryAction` the second one (clear filters, add a note). MB-4 uses `end` and
 * `thin_supply`; it adds no separate EndOfFeed or ThinSupplyNotice component. With `query` (a C-03
 * text search) the no-results and error frames take the search's own words (A2 T-E04, T-E05).
 * "No ideas match" draws the search-x icon with its two actions side by side (A2 T-C03).
 */
export function EmptyFeed({
  variant,
  reason = 'no_results',
  room,
  browseLabel,
  filtered = false,
  query,
  onAction,
  onSecondaryAction,
}: {
  variant: EmptyFeedVariant;
  reason?: EmptyReason;
  /** "Bedroom": the end of a filtered feed reads "You've seen every Bedroom idea so far." */
  room?: string;
  /** "Browse professionals for bedrooms" at the end of a filtered feed. */
  browseLabel?: string;
  filtered?: boolean;
  /** The text of a C-03 search: "No ideas match '{q}' yet." and "We couldn't search right now." */
  query?: string;
  onAction?: () => void;
  onSecondaryAction?: () => void;
}) {
  const f = frame(variant, reason, room, browseLabel, filtered, query);
  const action =
    f.action && onAction ? (
      <Button
        label={f.action.label}
        variant={f.action.variant}
        size="md"
        fullWidth={false}
        onPress={onAction}
      />
    ) : null;
  const secondary =
    f.secondary && onSecondaryAction ? (
      <Button
        label={f.secondary.label}
        variant={f.secondary.variant}
        size="md"
        fullWidth={false}
        onPress={onSecondaryAction}
      />
    ) : null;
  const Icon = f.icon;
  return (
    <View
      accessibilityRole={variant === 'error' ? 'alert' : undefined}
      testID={`empty-feed-${variant}`}
      style={[styles.root, f.rule && styles.rule]}
    >
      {Icon ? (
        <View testID="empty-feed-icon" accessibilityElementsHidden importantForAccessibility="no">
          <Icon
            size={size.iconLg}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
        </View>
      ) : null}
      {f.eyebrow ? (
        <Text variant="eyebrow" tone="tertiary">
          {f.eyebrow}
        </Text>
      ) : null}
      <Text variant="title2" accessibilityRole="header">
        {f.title}
      </Text>
      {f.body ? (
        <Text variant="body" tone="secondary">
          {f.body}
        </Text>
      ) : null}
      {f.inline && (action || secondary) ? (
        <View style={styles.inline} testID="empty-feed-actions">
          {action}
          {secondary}
        </View>
      ) : (
        <>
          {action}
          {secondary}
        </>
      )}
    </View>
  );
}

interface Frame {
  rule?: boolean;
  icon?: LucideIcon;
  /** The two actions sit side by side (kit k-inline), wrapping when they do not fit. */
  inline?: boolean;
  eyebrow?: string;
  title: string;
  body?: string;
  action?: { label: string; variant: 'primary' | 'secondary' | 'tertiary' };
  secondary?: { label: string; variant: 'primary' | 'secondary' | 'tertiary' };
}

function frame(
  variant: EmptyFeedVariant,
  reason: EmptyReason,
  room?: string,
  browseLabel?: string,
  filtered?: boolean,
  query?: string,
): Frame {
  switch (variant) {
    case 'thin_supply':
      return {
        rule: true,
        eyebrow: COPY['C01.thin.eyebrow'],
        title: COPY['C01.thin.title'],
        body: COPY['C01.thin.body'],
        action: { label: COPY['C01.browseProfessionals'], variant: 'secondary' },
      };
    case 'end':
      return {
        rule: true,
        eyebrow: COPY['C01.end.eyebrow'],
        title: room ? fmt.endTitleRoom(room) : COPY['C01.end.titleAll'],
        body: COPY['C01.end.body'],
        action: { label: browseLabel ?? COPY['C01.browseProfessionals'], variant: 'secondary' },
        secondary: filtered ? { label: COPY['C01.empty.clear'], variant: 'tertiary' } : undefined,
      };
    case 'error':
      if (query) {
        return {
          title: IDEAS.searchFailedTitle,
          body: IDEAS.searchFailedBody,
          action: { label: COPY['C01.retry'], variant: 'secondary' },
        };
      }
      return {
        title: COPY['C01.error.title'],
        body: COPY['C01.error.body'],
        action: { label: COPY['C01.retry'], variant: 'secondary' },
      };
    case 'offline':
      return { title: COPY['C01.offline.title'], body: COPY['C01.offline.body'] };
    case 'empty':
      switch (reason) {
        case 'no_boards':
          return {
            eyebrow: COPY['B01.empty.eyebrow'],
            title: COPY['B01.empty.title'],
            body: COPY['B01.empty.body'],
            action: { label: COPY['B01.empty.create'], variant: 'primary' },
            secondary: { label: COPY['B01.empty.browse'], variant: 'tertiary' },
          };
        case 'guest_boards':
          return {
            eyebrow: COPY['B01.empty.eyebrow'],
            title: COPY['B01.empty.title'],
            body: COPY['B01.guest.body'],
            action: { label: COPY['B01.guest.signIn'], variant: 'primary' },
          };
        case 'empty_board':
          return {
            title: COPY['B02.empty.title'],
            body: COPY['B02.empty.body'],
            action: { label: COPY['B02.empty.browse'], variant: 'primary' },
            secondary: { label: COPY['B02.empty.note'], variant: 'secondary' },
          };
        default:
          if (query) {
            return {
              icon: SearchX,
              inline: true,
              title: IDEAS.noResultsTitle(query),
              body: IDEAS.noResultsBody,
              action: { label: IDEAS.clearSearch, variant: 'secondary' },
              secondary: { label: COPY['C01.browseProfessionals'], variant: 'tertiary' },
            };
          }
          return {
            icon: SearchX,
            inline: true,
            title: COPY['C01.empty.title'],
            body: COPY['C01.empty.body'],
            action: { label: COPY['C01.empty.clear'], variant: 'secondary' },
            secondary: { label: COPY['C01.browseProfessionals'], variant: 'tertiary' },
          };
      }
  }
}

const styles = StyleSheet.create({
  root: {
    gap: space[12],
    paddingHorizontal: size.gutter,
    paddingVertical: space[32],
    alignItems: 'flex-start',
  },
  inline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[8] },
  rule: { borderTopWidth: size.hairline, borderTopColor: color.borderSubtle, marginTop: space[32] },
});
