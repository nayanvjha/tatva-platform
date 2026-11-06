import { useLocalSearchParams } from 'expo-router';
import { CategoryPage } from '@/components/studio/CategoryPage';

/**
 * ST-04 Category page (TC-4b, D-TC-68): `slug` is the Studio category; deep link
 * `tatva://studio/category/{slug}`. Only a slug travels in the link, never search text.
 */
export default function StudioCategoryRoute() {
  const { slug = '' } = useLocalSearchParams<{ slug: string }>();
  return <CategoryPage slug={slug} />;
}
