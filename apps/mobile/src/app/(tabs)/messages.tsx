import { MessageCircle } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';

/** M-01 Inbox is built with enquiries and messaging (P9). */
export default function MessagesScreen() {
  return (
    <Screen title="Messages">
      <EmptyState
        icon={MessageCircle}
        title="No conversations yet"
        body="Conversations with professionals and homeowners appear here once messaging opens."
      />
    </Screen>
  );
}
