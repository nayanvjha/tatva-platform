import { Compass } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';

/** H-30 Discover is built in P8 against verified data; until then it says so plainly. */
export default function DiscoverScreen() {
  return (
    <Screen eyebrow="Gurugram" title="Discover">
      <EmptyState
        icon={Compass}
        title="Verified professionals appear here"
        body="Tatva lists a professional only after they pass our checks. Search and profiles arrive in a later build."
      />
    </Screen>
  );
}
