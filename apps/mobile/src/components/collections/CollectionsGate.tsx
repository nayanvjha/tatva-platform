import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { collectionsAppOn } from '@/lib/collections';
import { useFeatures, useFeaturesLoaded } from '@/lib/features';
import { color } from '@/theme';
import { AppBar } from '../AppBar';
import { NotAvailableScreen } from '../NotAvailable';

/**
 * G-08: every collections screen needs both switches. A deep link that arrives while they are off
 * (or after they were turned off) shows "Not available" (prompt section 9).
 */
export function CollectionsGate({ title, children }: { title: string; children: ReactNode }) {
  const features = useFeatures();
  const loaded = useFeaturesLoaded();
  if (loaded && !collectionsAppOn(features)) return <NotAvailableScreen />;
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" title={title} />
      {children}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ safe: { flex: 1, backgroundColor: color.bgPage } });
