import { Linking } from 'react-native';
import { ForceUpdateScreen } from '@/components/States';
import { updateStoreUrl } from '@/lib/push';

/** `/app/update`: where the NTF-70 notice opens when the store page is unknown (D-P11-35). */
export default function UpdateRoute() {
  const url = updateStoreUrl();
  return <ForceUpdateScreen onUpdate={url ? () => void Linking.openURL(url) : undefined} />;
}
