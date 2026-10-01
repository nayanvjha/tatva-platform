import { Images } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';

/** P-13 Portfolio manager is built with media and portfolio (P5, P6). */
export default function PortfolioScreen() {
  return (
    <Screen title="Portfolio">
      <EmptyState
        icon={Images}
        title="Add your first project"
        body="Adding projects with photos opens in a later build. Homeowners decide on real work."
      />
    </Screen>
  );
}
