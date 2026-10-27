import { Bookmark, BookmarkCheck } from 'lucide-react-native';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { DETAIL } from './detail-copy';

/** A first name longer than this drops "Message {first}" to "Message" on a narrow phone. */
const LONG_FIRST = 10;
/** Narrower than the 390 reference phone (the sheet draws the short label at 360). */
const NARROW = 390;

/**
 * The C-02 sticky action bar (tatva-canvas `actbar()`): "Save" secondary while boards are on, and
 * "Message {first}" filling the rest, the only bronze fill on the screen. It sits at the foot and
 * never scrolls away. Offline both wait with one line above them; on the maker's own idea the bar
 * is Save only; a Message that cannot be used (block, restriction, re-enquiry wait) stays visible,
 * disabled with its reason. At 360 a long first name reads "Message" only.
 */
export function IdeaActionBar({
  first,
  onSave,
  saved,
  onMessage,
  own,
  offline,
  messageReason,
}: {
  first: string;
  /** Absent while boards are off. */
  onSave?: () => void;
  saved: boolean;
  onMessage: () => void;
  own: boolean;
  offline: boolean;
  /** Why Message is off (blocked, restricted, waiting); undefined when it can be used. */
  messageReason?: string;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const narrow = width < NARROW && first.length > LONG_FIRST;
  if (own && !onSave) return null;
  return (
    <View
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, space[12]) }]}
      testID="idea-action-bar"
    >
      {offline ? (
        <Text variant="caption" tone="secondary">
          {DETAIL.offlineNote}
        </Text>
      ) : null}
      <View style={styles.row}>
        {onSave ? (
          <View style={own ? styles.fill : null}>
            <Button
              label={saved ? DETAIL.saved : IDEAS.save}
              variant="secondary"
              icon={saved ? BookmarkCheck : Bookmark}
              fullWidth={own}
              disabled={offline}
              onPress={onSave}
            />
          </View>
        ) : null}
        {own ? null : (
          <View style={styles.fill}>
            <Button
              label={narrow ? DETAIL.messageShort : IDEAS.message(first)}
              accessibilityLabel={IDEAS.message(first)}
              disabled={offline || !!messageReason}
              reason={offline ? undefined : messageReason}
              onPress={onMessage}
            />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: space[8],
    paddingTop: space[12],
    paddingHorizontal: size.gutter,
    backgroundColor: color.surfaceRaised,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space[12] },
  fill: { flex: 1, minWidth: 0 },
});
