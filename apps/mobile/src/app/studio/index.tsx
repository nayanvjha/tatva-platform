import { SafeAreaView } from 'react-native-safe-area-context';
import { StyleSheet } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { STUDIO } from '@/components/studio/copy';
import { StudioFeed } from '@/components/studio/StudioFeed';
import { color } from '@/theme';

/** ST-01 Studio feed (28-DESIGN-STUDIO Phase 1); deep link `/studio`. */
export default function StudioRoute() {
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" title={STUDIO.title} />
      <StudioFeed />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
});
