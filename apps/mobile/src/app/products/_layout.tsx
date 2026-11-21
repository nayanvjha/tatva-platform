import { Stack } from 'expo-router';
import { FeatureGate } from '@/components/NotAvailable';
import { color } from '@/theme';

/**
 * EC-019 products on the phone (EC-P-02 to EC-P-06): browse and search, the product page and the
 * member's questions to suppliers. Behind `catalogue` (D-EC-01: on in dev and staging, off in
 * production); a deep link that arrives while it is off gets the "not available" screen.
 */
export default function ProductsLayout() {
  return (
    <FeatureGate ids={['catalogue']}>
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.bgPage } }}
      />
    </FeatureGate>
  );
}
