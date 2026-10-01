import { Link } from 'expo-router';
import { CircleAlert } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';

/** Unknown deep links (spec §22 order 13: links are validated against known routes). */
export default function NotFound() {
  return (
    <Screen title="Not available">
      <EmptyState
        icon={CircleAlert}
        tone="danger"
        title="This page is not available"
        body="The link may be old, or the page may no longer be public."
        action={
          <Link href="/">
            <Text variant="label" tone="link">
              Back to Discover
            </Text>
          </Link>
        }
      />
    </Screen>
  );
}
