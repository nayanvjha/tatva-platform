import type { DesignSceneAny } from '@tatva/contracts';
import { isApproximateFromPhoto } from '@tatva/design';
import { StyleSheet, View } from 'react-native';
import { t } from '@/components/ai-workspace/workspace-copy';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme';

/**
 * ARD 11 (prompt 11 E "Frontend app" 2, G): a room made from a photo says so on every room
 * designer surface until every room size is confirmed on site (`site_verified`) or calibrated.
 * `ApproximateBanner` is the persistent banner of DS-03 and DS-04 (no dismiss); `ApproximateLabel`
 * is the line on the 3D view's header. Neither changes anything else in the room designer.
 */
export function ApproximateBanner({ scene }: { scene: DesignSceneAny | null | undefined }) {
  if (!scene || !isApproximateFromPhoto(scene)) return null;
  return (
    <View testID="approximate-banner">
      <Banner tone="info" title={t('ws.scene.banner')} />
    </View>
  );
}

export function ApproximateLabel({ scene }: { scene: DesignSceneAny | null | undefined }) {
  if (!scene || !isApproximateFromPhoto(scene)) return null;
  return (
    <View style={styles.label} testID="approximate-label">
      <Text variant="caption" style={styles.text}>
        {t('ws.scene.title')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    alignSelf: 'flex-start',
    backgroundColor: color.infoBg,
    borderRadius: radius.ctl,
    paddingHorizontal: space[8],
    paddingVertical: space[4],
  },
  text: { color: color.infoText },
});
