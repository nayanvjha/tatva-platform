import { useLocalSearchParams } from 'expo-router';
import { ProductBrowseScreen } from '@/components/products/ProductBrowseScreen';

/** EC-P-02 and EC-P-03: `tatva://products/browse?category=bed` or `?q=walnut%20bed`. */
export default function ProductBrowseRoute() {
  const { q, category } = useLocalSearchParams<{ q?: string; category?: string }>();
  return <ProductBrowseScreen initialQ={q} initialCategory={category} />;
}
