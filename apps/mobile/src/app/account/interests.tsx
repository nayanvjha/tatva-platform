import { CommunityGate } from '@/components/community/CommunityGate';
import { InterestsScreen } from '@/components/community/InterestsScreen';

/**
 * ST-05 Interests (TC-6a, D-TC-95): from Account and from the "Why these" line on C-01. Hidden with
 * the community switch (MVP-T2-4): a direct link goes back to Account while it is off.
 */
export default function InterestsRoute() {
  return (
    <CommunityGate away="/account">
      <InterestsScreen />
    </CommunityGate>
  );
}
