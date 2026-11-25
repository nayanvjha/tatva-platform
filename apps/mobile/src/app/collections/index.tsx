import { ScrollView, StyleSheet } from 'react-native';
import { CollectionsGate } from '@/components/collections/CollectionsGate';
import { CollectionsHomeView } from '@/components/collections/CollectionsHome';
import { COLLECTIONS } from '@/components/collections/copy';
import { space } from '@/theme';

/** G-08 COL-01: collections home; deep link `tatva://collections` (the web's `/collections`). */
export default function CollectionsRoute() {
  return (
    <CollectionsGate title={COLLECTIONS.title}>
      <ScrollView contentContainerStyle={styles.body}>
        <CollectionsHomeView />
      </ScrollView>
    </CollectionsGate>
  );
}

const styles = StyleSheet.create({ body: { padding: space[16] } });
