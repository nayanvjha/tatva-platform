import type { ConversationSummary, Counterpart, Message } from '@tatva/contracts';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '../Button';
import { Stack } from '../Layout';
import { Text } from '../Text';
import { CallLinkCard, CallLinkSheet, JoinCallDialog } from './CallLink';
import { Composer } from './Composer';
import { ConversationHeader } from './ConversationHeader';
import { ConversationRow } from './ConversationRow';
import { DeclineSheet } from './DeclineSheet';
import { renderMessage, type RenderContext } from './MessageRenderer';
import { PhoneNumberBanner, PhoneNumberNotice } from './PhoneNumberNotice';
import { ReadOnlyFooter } from './ReadOnlyFooter';
import { DaySeparator, NewMessagePill } from './ThreadParts';

/** Gallery fixtures (sheet sample names); ids are placeholders for the gallery only. */
const id = (n: number) => `00000000-0000-4000-8000-0000000009${String(n).padStart(2, '0')}`;
const NOW = '2026-10-25T10:42:00.000Z';
export const KIT_PRO: Extract<Counterpart, { kind: 'professional' }> = {
  kind: 'professional',
  professional_id: id(1),
  slug: 'ananya-sethi',
  display_name: 'Ananya Sethi',
  cover: null,
  is_former_member: false,
  available: true,
};
export const KIT_ROW: ConversationSummary = {
  id: id(2),
  status: 'active',
  origin: 'enquiry',
  counterpart: KIT_PRO,
  category: null,
  locality: null,
  last_message: {
    snippet: 'Which rooms get the morning light?',
    kind: 'text',
    sender_is_me: false,
    created_at: NOW,
  },
  last_message_at: NOW,
  unread_count: 2,
  can_send: true,
  read_only_reason: null,
  has_open_consultation: false,
  created_at: NOW,
  enquiry_at: NOW,
};
const message = (over: Partial<Message>): Message => ({
  id: id(10),
  kind: 'text',
  sender: 'counterpart',
  body: 'Yes, Saturday works.',
  call_link: null,
  system_event: null,
  attachments: [],
  hidden: false,
  hidden_state: null,
  reported_by_me: false,
  client_msg_id: null,
  created_at: NOW,
  ...over,
});
export const KIT_MESSAGES: Message[] = [
  message({ id: id(11) }),
  message({ id: id(12), sender: 'me', body: 'Thank you.', client_msg_id: id(40) }),
  message({
    id: id(13),
    body: 'The builder plan is at https://example.com/sector56/tower-c. You can reach me on 98765 43210.',
  }),
  message({ id: id(14), hidden: true, hidden_state: 'removed', body: null }),
  message({
    id: id(15),
    kind: 'call_link',
    body: null,
    call_link: {
      url: 'https://meet.google.com/abc-defg-hij',
      host_label: 'Google Meet',
      replaced: false,
    },
  }),
  message({
    id: id(16),
    kind: 'system',
    sender: 'system',
    body: null,
    system_event: { type: 'enquiry_declined', reason_code: 'fully_booked' },
  }),
  message({ id: id(17), kind: 'board' as Message['kind'], body: null }),
];

/** The P9 and P12 kit in the gallery (`app/dev/kit.tsx`), for the founder's TestFlight check. */
export function MessagingKit({ toast }: { toast: (text: string) => void }) {
  const [draft, setDraft] = useState('');
  const [sheet, setSheet] = useState<null | 'decline' | 'link' | 'join' | 'phone'>(null);
  const close = () => setSheet(null);
  const ctx: RenderContext = {
    viewer: 'homeowner',
    counterpartFirst: 'Ananya',
    readOnly: false,
    offline: false,
    onJoin: () => setSheet('join'),
    onCopyLink: () => toast('Link copied'),
    onLongPress: () => toast('Copy text'),
  };
  return (
    <Stack gap={16}>
      <Text variant="eyebrow" tone="tertiary">
        Messaging (P9, P12)
      </Text>
      <ConversationRow conversation={KIT_ROW} onPress={() => toast('Pressed')} />
      <ConversationRow
        conversation={{ ...KIT_ROW, status: 'declined', unread_count: 0 }}
        onPress={() => toast('Pressed')}
      />
      <ConversationHeader
        counterpart={KIT_PRO}
        subtitle="Interior Designer · Sethi Design Studio"
        onBack={() => toast('Back')}
      />
      <DaySeparator label="Today" />
      <View>
        {KIT_MESSAGES.map((m) => (
          <View key={m.id}>{renderMessage(m, ctx)}</View>
        ))}
      </View>
      <CallLinkCard
        url="https://us02web.zoom.us/j/8812345678"
        mine
        time="9:58 am"
        counterpartFirst="Ritu"
        canEdit
        onJoin={() => setSheet('join')}
        onCopy={() => toast('Link copied')}
        onEdit={() => setSheet('link')}
      />
      <NewMessagePill count={1} onPress={() => toast('Pressed')} />
      <Composer
        value={draft}
        onChange={setDraft}
        onSend={() => setSheet('phone')}
        placeholderName="Ananya"
      />
      <PhoneNumberBanner onSendAnyway={() => toast('Sent')} />
      <ReadOnlyFooter
        state={{ kind: 'declined', name: 'Meera', reenquiryDate: 'Sun 1 Nov 2026' }}
        onAction={() => toast('Pressed')}
      />
      <ReadOnlyFooter state={{ kind: 'formerMember', viewer: 'professional' }} />
      <Button label="Decline sheet" variant="secondary" onPress={() => setSheet('decline')} />
      <Button label="Call link sheet" variant="secondary" onPress={() => setSheet('link')} />
      <DeclineSheet
        visible={sheet === 'decline'}
        firstName="Ritu"
        onClose={close}
        onSubmit={() => Promise.resolve('ok' as const)}
      />
      <CallLinkSheet
        visible={sheet === 'link'}
        onClose={close}
        onSubmit={() => Promise.resolve('ok' as const)}
      />
      <JoinCallDialog
        visible={sheet === 'join'}
        url="https://meet.google.com/abc-defg-hij"
        onOpen={close}
        onCopy={() => toast('Link copied')}
        onCancel={close}
      />
      <PhoneNumberNotice visible={sheet === 'phone'} onEdit={close} onSendAnyway={close} />
    </Stack>
  );
}
