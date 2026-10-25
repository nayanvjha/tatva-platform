import type { BlockedUser } from '@tatva/contracts';
import { useState } from 'react';
import { Stack } from '../Layout';
import { Button } from '../Button';
import { ContactBar } from '../discovery/ContactBar';
import { ConversationRow } from '../messaging/ConversationRow';
import { KIT_ROW } from '../messaging/MessagingKit';
import { ReadOnlyFooter } from '../messaging/ReadOnlyFooter';
import { MessageBubble } from '../messaging/ThreadParts';
import { Text } from '../Text';
import { BlockedPersonRow, UnblockDialog } from './BlockedPersonRow';
import { BlockReportSheet, type SafetyTarget } from './BlockReportSheet';
import { MENU } from './copy';
import { OverflowButton, OverflowMenu } from './OverflowMenu';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const KIT_BLOCKED: BlockedUser[] = [
  {
    user_id: id(901),
    display_name: 'Rohit Yadav',
    is_professional: true,
    avatar: null,
    blocked_at: '2026-10-20T10:00:00.000Z',
  },
  {
    user_id: id(902),
    display_name: 'Sunita',
    is_professional: false,
    avatar: null,
    blocked_at: '2026-10-18T10:00:00.000Z',
  },
];

const TARGETS: Record<string, SafetyTarget> = {
  person: { kind: 'user', first: 'Rohit' },
  personBlocked: { kind: 'user', first: 'Rohit', alreadyBlocked: true },
  message: {
    kind: 'message',
    first: 'Rohit',
    quote: 'Send me your number now and I will come over tonight. Decide today or I move on.',
  },
  project: {
    kind: 'portfolio_project',
    first: 'Rohit',
    title: 'Compact modular kitchen for a 3 BHK',
  },
  photo: {
    kind: 'portfolio_image',
    first: 'Rohit',
    caption: 'Kitchen, DLF Phase 2. Breakfast counter and tall storage.',
  },
};

/** The P10 kit in the gallery (`app/dev/kit.tsx`), for the founder's TestFlight check. */
export function SafetyKit({ toast }: { toast: (text: string) => void }) {
  const [sheet, setSheet] = useState<keyof typeof TARGETS | null>(null);
  const [menu, setMenu] = useState(false);
  const [unblock, setUnblock] = useState<string | null>(null);
  return (
    <Stack gap={16}>
      <Text variant="eyebrow" tone="tertiary">
        Safety (P10)
      </Text>
      <OverflowButton onPress={() => setMenu(true)} />
      <OverflowMenu
        visible={menu}
        title={MENU.more}
        onClose={() => setMenu(false)}
        items={[
          { label: MENU.viewProfile, onPress: () => toast('View profile') },
          { label: MENU.blockOrReport, onPress: () => setSheet('person') },
        ]}
      />
      {Object.keys(TARGETS).map((k) => (
        <Button key={k} label={`A-22: ${k}`} variant="secondary" onPress={() => setSheet(k)} />
      ))}
      {sheet ? (
        <BlockReportSheet
          visible
          target={TARGETS[sheet]!}
          onClose={() => setSheet(null)}
          onReport={() => Promise.resolve('ok' as const)}
          onBlock={() => Promise.resolve('ok' as const)}
        />
      ) : null}
      <ConversationRow
        conversation={{ ...KIT_ROW, read_only_reason: 'blocked', can_send: false, unread_count: 0 }}
        onPress={() => toast('Pressed')}
      />
      <MessageBubble text="" mine={false} hidden hiddenState="under_review" />
      <MessageBubble text="Send me your number now." mine={false} reportedByMe />
      <ReadOnlyFooter state={{ kind: 'blocked' }} />
      <ContactBar firstName="Kavya" state="blocked" onMessage={() => undefined} />
      {KIT_BLOCKED.map((p) => (
        <BlockedPersonRow key={p.user_id} person={p} onUnblock={() => setUnblock(p.display_name)} />
      ))}
      <BlockedPersonRow person={KIT_BLOCKED[0]!} offline onUnblock={() => undefined} />
      <UnblockDialog
        visible={unblock !== null}
        name={unblock ?? ''}
        submitting={false}
        onConfirm={() => {
          setUnblock(null);
          toast('Unblocked');
        }}
        onCancel={() => setUnblock(null)}
      />
    </Stack>
  );
}
