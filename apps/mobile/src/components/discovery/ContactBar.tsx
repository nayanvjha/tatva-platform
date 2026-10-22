import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { CONTACT } from './copy';

export type ContactState = 'ready' | 'loading' | 'offline' | 'restricted' | 'own';

/**
 * The sticky contact bar (H-32): one caption that Tatva never shares phone numbers and one
 * primary "Message {first}" (MVP-D-084). Offline and restricted keep the button visible but
 * disabled with the reason; on the professional's own profile the bar is not drawn. Guests press
 * it too: the screen sends them to sign-in and back (AUTH-014).
 */
export function ContactBar({
  firstName,
  state = 'ready',
  onMessage,
  loadingReason,
}: {
  firstName: string;
  state?: ContactState;
  onMessage: () => void;
  /** Why the button waits while the screen loads ("Loading the profile"). */
  loadingReason?: string;
}) {
  const insets = useSafeAreaInsets();
  if (state === 'own') return null;
  const reason =
    state === 'offline'
      ? CONTACT.offline(firstName)
      : state === 'restricted'
        ? CONTACT.restricted
        : state === 'loading'
          ? loadingReason
          : undefined;
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, space[12]) }]}>
      <Text variant="caption" tone="secondary">
        {CONTACT.never(firstName)}
      </Text>
      <Button
        label={CONTACT.message(firstName)}
        onPress={onMessage}
        disabled={state !== 'ready'}
        reason={reason}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: space[8],
    paddingTop: space[12],
    paddingHorizontal: space[16],
    backgroundColor: color.surfaceRaised,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
});
