import { StyleSheet, View } from 'react-native';
import { SUPPORT_EMAIL } from '@/lib/links';
import { color, radius, size, space } from '@/theme';
import { Text } from './Text';

/**
 * Marked placeholder box (account sheet x-ph): dashed edge, white ground, a warning-coloured
 * eyebrow naming what is missing and one selectable line. Used where copy or a contact waits for
 * counsel or the founder; `tall` keeps room for a long counsel text.
 */
export function Placeholder({
  label,
  text,
  tall = false,
}: {
  label: string;
  text: string;
  tall?: boolean;
}) {
  return (
    <View style={[styles.box, tall && styles.tall]}>
      <Text variant="eyebrow" style={styles.label}>
        {label}
      </Text>
      <Text variant="small" tone="secondary" selectable>
        {text}
      </Text>
    </View>
  );
}

/**
 * The support contact: the address as selectable text once it is set (EXPO_PUBLIC_SUPPORT_EMAIL),
 * otherwise the designed placeholder (MVP-D-046 pending).
 */
export function SupportContact() {
  if (SUPPORT_EMAIL) {
    return (
      <Text variant="body" selectable accessibilityLabel={`Tatva support, ${SUPPORT_EMAIL}`}>
        {SUPPORT_EMAIL}
      </Text>
    );
  }
  return (
    <Placeholder
      label="Placeholder: support contact"
      text="The Tatva support address appears here as selectable text once the owner confirms it."
    />
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderDefault,
    borderRadius: radius.tile,
    paddingVertical: space[12],
    paddingHorizontal: space[16],
    backgroundColor: color.surfaceRaised,
    gap: space[4],
  },
  tall: { minHeight: space[80] * 3 + space[40] },
  label: { color: color.warningText },
});
