import { useLocalSearchParams } from 'expo-router';
import { AiDesignLink } from '@/components/ai/AiDesignLink';

/** `/ai/designs/{id}`: one AI design (prompt 70.10, A1); opens AI-10 or AI-01 (D-A1-26). */
export default function AiDesignRoute() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return <AiDesignLink id={id} />;
}
