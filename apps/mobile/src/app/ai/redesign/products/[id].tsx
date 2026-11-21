import { useLocalSearchParams } from 'expo-router';
import { DesignProducts } from '@/components/ai/RedesignProducts';

/** EC-010 (spec EC-R-09): the products in one redesign, each with its label. */
export default function RedesignProductsRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <DesignProducts runId={id} />;
}
