import { useLocalSearchParams } from 'expo-router';
import { CategoryPage } from '@/components/studio/CategoryPage';

/**
 * ST-04 Category page (TC-4b, D-TC-68): `slug` is the Studio category; deep link
 * `tatva://studio/category/{slug}`. Only a slug travels in the link, never search text.
 */
export default function StudioCategoryRoute() {
  const { slug = '', from } = useLocalSearchParams<{ slug: string; from?: string }>();
  // TC-5b (D-TC-87): ST-02's "See all" says where it came from; anything else is a link.
  return <CategoryPage slug={slug} from={from === 'detail' ? 'detail' : 'link'} />;
}
