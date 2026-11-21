import { useLocalSearchParams } from 'expo-router';
import { EnquiryThreadScreen } from '@/components/products/EnquiryScreens';

/** EC-P-06: one question to a supplier and its answers. */
export default function EnquiryRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <EnquiryThreadScreen id={id} />;
}
