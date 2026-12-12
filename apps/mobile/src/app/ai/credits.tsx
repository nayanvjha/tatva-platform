import { AiCredits } from '@/components/ai/AiCredits';
import { FeatureGate } from '@/components/NotAvailable';

/**
 * Design parity P2.7 (screens 042-043): Tatva AI credits. Behind `features.credits` (G-24, off by
 * default and never turned on here): a link that arrives while it is off shows "Not available".
 */
export default function AiCreditsRoute() {
  return (
    <FeatureGate ids={['credits']}>
      <AiCredits />
    </FeatureGate>
  );
}
