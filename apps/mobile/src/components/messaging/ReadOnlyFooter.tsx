import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { FOOTER } from './copy';

export type FooterState =
  | { kind: 'declined'; name: string; reenquiryDate: string | null }
  | { kind: 'reenquiry'; name: string }
  | { kind: 'declinedByYou' }
  | { kind: 'formerMember'; viewer: 'homeowner' | 'professional' }
  | { kind: 'unavailable'; name: string }
  | { kind: 'suspended' };

/**
 * The read-only footer (homeowner `x-readonly`, professional `foot()`, promoted to the kit): the
 * status sits in the composer's place with at most one action. Neutral, never red (M-02
 * "Declined" note). Offline keeps the state and disables the action with its reason.
 */
export function ReadOnlyFooter({
  state,
  offline = false,
  onAction,
}: {
  state: FooterState;
  offline?: boolean;
  /** "Find other professionals" or "Send a new enquiry". */
  onAction?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { text, action } = describe(state);
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, space[12]) }]}>
      <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
        {text}
      </Text>
      {action && onAction ? (
        <Button
          label={action}
          variant={state.kind === 'reenquiry' ? 'primary' : 'secondary'}
          onPress={onAction}
          disabled={offline}
          reason={offline ? FOOTER.offline : undefined}
        />
      ) : null}
    </View>
  );
}

function describe(state: FooterState): { text: string; action: string | null } {
  switch (state.kind) {
    case 'declined':
      return { text: FOOTER.declined(state.name, state.reenquiryDate), action: FOOTER.findOthers };
    case 'reenquiry':
      return { text: FOOTER.reenquiry(state.name), action: FOOTER.sendNew };
    case 'declinedByYou':
      return { text: FOOTER.declinedByYou, action: null };
    case 'formerMember':
      return {
        text: state.viewer === 'homeowner' ? FOOTER.formerMember : FOOTER.formerMemberPro,
        action: null,
      };
    case 'unavailable':
      return { text: FOOTER.unavailable(state.name), action: null };
    case 'suspended':
      return { text: FOOTER.suspended, action: null };
  }
}

const styles = StyleSheet.create({
  bar: {
    gap: space[8],
    paddingTop: space[12],
    paddingHorizontal: space[16],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
    backgroundColor: color.surfaceRaised,
  },
});
