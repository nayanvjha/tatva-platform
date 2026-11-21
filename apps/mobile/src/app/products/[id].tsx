import { useLocalSearchParams } from 'expo-router';
import { ProductScreen } from '@/components/products/ProductScreen';

/** EC-P-04: `tatva://products/<id>`, one product page. */
export default function ProductRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <ProductScreen id={id} />;
}
