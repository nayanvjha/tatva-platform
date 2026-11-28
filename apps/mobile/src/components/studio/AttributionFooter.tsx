import type { StudioCredit } from '@tatva/contracts';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { size, space } from '@/theme';
import { Text } from '../Text';
import { STUDIO } from './copy';

export type AttributionCredit =
  | { kind: 'licence'; text: string; url: string | null }
  | { kind: 'professional'; name: string; onProfile: () => void }
  | { kind: 'ai' };

/** The footer's credit for the server's credit; a professional's name opens their profile. */
export function footerCredit(
  credit: StudioCredit,
  onProfile: (slug: string) => void,
): AttributionCredit {
  if (credit.kind === 'professional') {
    return { kind: 'professional', name: credit.name, onProfile: () => onProfile(credit.slug) };
  }
  if (credit.kind === 'source') return { kind: 'licence', text: credit.text, url: credit.url };
  return { kind: 'ai' };
}

/**
 * AttributionFooter (TC3.3, D-TC-48; TC-5b, D-TC-79, D-TC-80): who made the design, in Plex 13
 * (caption) on the secondary tone, with the rights line under it when the server sends one.
 * - A licence: its attribution text exactly as the licence gives it; a link only when the licence
 *   requires one, opened outside the app and never loaded as an image.
 * - A professional: "Photo by {name}", a link to their profile (44 pt target).
 * - AI: "Made with Tatva AI", never a person.
 */
export function AttributionFooter(
  props: ({ text: string; url: string | null } | { credit: AttributionCredit }) & {
    rightsLine?: string | null;
  },
) {
  const credit: AttributionCredit =
    'credit' in props ? props.credit : { kind: 'licence', text: props.text, url: props.url };
  return (
    <View style={styles.footer} testID="attribution-footer">
      {credit.kind === 'licence' ? (
        <>
          <Text
            variant="caption"
            tone="secondary"
            accessibilityLabel={`${STUDIO.attribution}: ${credit.text}`}
          >
            {credit.text}
          </Text>
          {credit.url ? (
            <Pressable
              accessibilityRole="link"
              accessibilityHint={STUDIO.attributionLinkHint}
              onPress={() => void Linking.openURL(credit.url!).catch(() => undefined)}
              hitSlop={space[12]}
              style={styles.link}
            >
              <Text variant="caption" tone="link">
                {STUDIO.attributionLink}
              </Text>
            </Pressable>
          ) : null}
        </>
      ) : credit.kind === 'professional' ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${STUDIO.attribution}: ${STUDIO.photoBy(credit.name)}`}
          accessibilityHint={STUDIO.photoByHint}
          onPress={credit.onProfile}
          style={styles.link}
        >
          <Text variant="caption" tone="link">
            {STUDIO.photoBy(credit.name)}
          </Text>
        </Pressable>
      ) : (
        <Text
          variant="caption"
          tone="secondary"
          accessibilityLabel={`${STUDIO.attribution}: ${STUDIO.madeWithAi}`}
        >
          {STUDIO.madeWithAi}
        </Text>
      )}
      {props.rightsLine ? (
        <Text variant="caption" tone="tertiary" testID="rights-line">
          {props.rightsLine}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space[4] },
  link: { minHeight: size.target, justifyContent: 'center', alignSelf: 'flex-start' },
});
