import type { StudioDesignAttribution } from '@tatva/contracts';
import { BadgeCheck, Ruler } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { StatusPill } from '../Display';
import { STUDIO } from './copy';

/**
 * FactBadges (TC-5b, D-TC-81): "Reviewed" and "Site-verified sizes", each with its words, only when
 * the server says its fact holds. The server serves both false today (no Studio design links to a
 * review or a design scene), so nothing renders; with both false this draws nothing at all.
 */
export function FactBadges({ badges }: { badges: StudioDesignAttribution['badges'] }) {
  if (!badges.reviewed && !badges.site_verified_sizes) return null;
  return (
    <View style={styles.row} testID="fact-badges">
      {badges.reviewed ? (
        <StatusPill tone="success" icon={BadgeCheck} label={STUDIO.badges.reviewed} />
      ) : null}
      {badges.site_verified_sizes ? (
        <StatusPill tone="success" icon={Ruler} label={STUDIO.badges.siteVerifiedSizes} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
