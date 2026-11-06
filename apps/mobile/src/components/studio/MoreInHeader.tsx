import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { studioCategoryHref } from '@/lib/studio';
import { size, space } from '@/theme';
import { Text } from '../Text';
import { STUDIO } from './copy';

/**
 * The "More in {category}" heading on both ST-02 screens with "See all" (TC-5b, D-TC-87), which
 * opens ST-04 for the category; ST-04 then reports `from: 'detail'`. The link is a 44 pt target.
 */
export function MoreInHeader({ name, slug }: { name: string; slug: string }) {
  return (
    <View style={styles.head}>
      <Text variant="title3" accessibilityRole="header" style={styles.flex}>
        {STUDIO.moreIn(name)}
      </Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={STUDIO.seeAllIn(name)}
        onPress={() => router.push(studioCategoryHref(slug, 'detail'))}
        style={styles.link}
      >
        <Text variant="small" tone="link">
          {STUDIO.seeAll}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  flex: { flex: 1 },
  link: { minHeight: size.target, justifyContent: 'center' },
});
