import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { size, space } from '@/theme';
import { Text } from '../Text';
import { STUDIO } from './copy';

/**
 * AttributionFooter (TC3.3, D-TC-48): the licence's attribution text exactly as the licence gives
 * it, in Plex 13 (caption) on the secondary tone. A link only when the licence requires one; it
 * opens outside the app and is never loaded as an image.
 */
export function AttributionFooter({ text, url }: { text: string; url: string | null }) {
  return (
    <View style={styles.footer} testID="attribution-footer">
      <Text
        variant="caption"
        tone="secondary"
        accessibilityLabel={`${STUDIO.attribution}: ${text}`}
      >
        {text}
      </Text>
      {url ? (
        <Pressable
          accessibilityRole="link"
          accessibilityHint={STUDIO.attributionLinkHint}
          onPress={() => void Linking.openURL(url).catch(() => undefined)}
          hitSlop={space[12]}
          style={styles.link}
        >
          <Text variant="caption" tone="link">
            {STUDIO.attributionLink}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space[4] },
  link: { minHeight: size.target, justifyContent: 'center', alignSelf: 'flex-start' },
});
