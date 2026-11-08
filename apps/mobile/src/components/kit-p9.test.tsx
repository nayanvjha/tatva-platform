import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Message } from '@tatva/contracts';
import { MessageCircle } from 'lucide-react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CallLinkCard, CallLinkSheet, JoinCallDialog, hostOf } from './messaging/CallLink';
import { Composer } from './messaging/Composer';
import { ConversationHeader } from './messaging/ConversationHeader';
import { ConversationRow } from './messaging/ConversationRow';
import { DeclineSheet } from './messaging/DeclineSheet';
import { KIT_MESSAGES, KIT_PRO, KIT_ROW, MessagingKit } from './messaging/MessagingKit';
import {
  MESSAGE_RENDERERS,
  renderMessage,
  systemText,
  type RenderContext,
} from './messaging/MessageRenderer';
import { PhoneNumberNotice } from './messaging/PhoneNumberNotice';
import { ReadOnlyFooter } from './messaging/ReadOnlyFooter';
import { MessageBubble, NewMessagePill } from './messaging/ThreadParts';
import { TabIcon } from './TabBar';

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('https://meet.google.com/qzt-hbnm-vkd')),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), replace: jest.fn() },
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const NOW = new Date('2026-10-25T10:42:00.000Z');
const ctx: RenderContext = {
  viewer: 'homeowner',
  counterpartFirst: 'Ananya',
  readOnly: false,
  offline: false,
};

describe('ConversationRow (51.1)', () => {
  it('names the row for screen readers and shows unread, time and the verified mark', () => {
    const onPress = jest.fn();
    wrap(<ConversationRow conversation={KIT_ROW} onPress={onPress} now={NOW} />);
    const row = screen.getByRole('button', {
      name: 'Ananya Sethi, verified, 2 unread, last message 4:12 pm',
    });
    fireEvent.press(row);
    expect(onPress).toHaveBeenCalled();
    expect(screen.getByText('Which rooms get the morning light?')).toBeTruthy();
    expect(screen.getByText('2', { includeHiddenElements: true })).toBeTruthy();
  });

  it('prefixes own messages, shows Call link, and lets a pill replace the preview', () => {
    const { rerender } = wrap(
      <ConversationRow
        conversation={{
          ...KIT_ROW,
          unread_count: 0,
          last_message: {
            ...KIT_ROW.last_message!,
            sender_is_me: true,
            snippet: 'Yes, Saturday morning works.',
          },
        }}
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    expect(screen.getByText('You: Yes, Saturday morning works.')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ConversationRow
          conversation={{
            ...KIT_ROW,
            last_message: { ...KIT_ROW.last_message!, kind: 'call_link', snippet: null },
          }}
          onPress={jest.fn()}
          now={NOW}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByText('Call link')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ConversationRow
          conversation={{ ...KIT_ROW, status: 'declined' }}
          onPress={jest.fn()}
          now={NOW}
        />
      </SafeAreaProvider>,
    );
    expect(screen.getByText('Declined')).toBeTruthy();
    expect(screen.queryByText('Which rooms get the morning light?')).toBeNull();
  });

  it('shows a former member with no badge and the Closed pill', () => {
    wrap(
      <ConversationRow
        conversation={{
          ...KIT_ROW,
          counterpart: { ...KIT_PRO, is_former_member: true, display_name: '' },
        }}
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    expect(screen.getByText('Former member')).toBeTruthy();
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByText('Verified')).toBeNull();
  });

  it('tags a professional new enquiry, keeps the preview, adds the context line and 99+', () => {
    wrap(
      <ConversationRow
        conversation={{
          ...KIT_ROW,
          status: 'new',
          unread_count: 120,
          counterpart: { kind: 'homeowner', name: 'Ritu Sharma', is_former_member: false },
          category: { id: KIT_ROW.id, slug: 'interior-designer', name: 'Interior Designer' },
          locality: { id: KIT_ROW.id, slug: 'sector-56', name: 'Sector 56' },
        }}
        showNewPill
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    expect(screen.getByText('Enquiry')).toBeTruthy();
    expect(screen.getByText('Interior Designer, Sector 56')).toBeTruthy();
    expect(screen.getByText('Which rooms get the morning light?')).toBeTruthy();
    expect(screen.getByText('99+', { includeHiddenElements: true })).toBeTruthy();
  });

  it('reads "Waiting {age}" from when the enquiry started and drops an empty context line', () => {
    wrap(
      <ConversationRow
        conversation={{
          ...KIT_ROW,
          status: 'new',
          counterpart: { kind: 'homeowner', name: 'Aditya Kapoor', is_former_member: false },
          enquiry_at: new Date(NOW.getTime() - 5 * 3_600_000).toISOString(),
        }}
        showNewPill
        waiting
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    expect(screen.getByText('Waiting 5 h')).toBeTruthy();
    expect(screen.queryByText(/Unknown/)).toBeNull();
    expect(screen.getByLabelText(/Aditya Kapoor, Enquiry/)).toBeTruthy();
  });
});

describe('the tab badge (51.12)', () => {
  it('counts conversations and caps at 9+', () => {
    const { rerender } = render(<TabIcon icon={MessageCircle} focused={false} badge={3} />);
    expect(screen.getByText('3', { includeHiddenElements: true })).toBeTruthy();
    rerender(<TabIcon icon={MessageCircle} focused={false} badge={12} />);
    expect(screen.getByText('9+', { includeHiddenElements: true })).toBeTruthy();
    rerender(<TabIcon icon={MessageCircle} focused={false} badge={0} />);
    expect(screen.queryByTestId('tab-badge')).toBeNull();
  });
});

describe('bubbles render text only (MSG-016, D-P9-03)', () => {
  it('keeps links, numbers, markup and script as plain selectable text', () => {
    const hostile = '<script>alert(1)</script> **bold** https://evil.example 98765 43210';
    render(<MessageBubble text={hostile} mine={false} />);
    const node = screen.getByText(hostile);
    expect(node.props.selectable).toBe(true);
    expect(node.props.dataDetectorType).toBe('none');
  });

  it('shows the neutral placeholder for a hidden message', () => {
    render(<MessageBubble text="anything" mine={false} hidden />);
    expect(screen.getByText('This message was removed by Tatva.')).toBeTruthy();
    expect(screen.queryByText('anything')).toBeNull();
  });
});

describe('the renderer registry (P9.10-5)', () => {
  it('registers text, system, call links, boards (MB-3) and briefs (TB-3) and falls back safely', () => {
    expect(Object.keys(MESSAGE_RENDERERS).sort()).toEqual([
      'board',
      'brief',
      'call_link',
      'document',
      'project_event',
      'system',
      'text',
    ]);
    // A board message without its card (an older server) falls back to the neutral line.
    const unknown = KIT_MESSAGES.find((m) => m.kind === ('board' as Message['kind']))!;
    render(<>{renderMessage(unknown, ctx)}</>);
    expect(screen.getByText("This message can't be shown in this version of Tatva.")).toBeTruthy();
  });

  it('writes each system line from the viewer’s side', () => {
    const sys = (type: string, reason?: string) =>
      ({
        ...KIT_MESSAGES[0]!,
        kind: 'system',
        system_event: { type, reason_code: reason },
      }) as Message;
    expect(systemText(sys('enquiry_declined', 'fully_booked'), ctx)).toBe(
      'Ananya declined this enquiry. Reason: Fully booked right now.',
    );
    expect(systemText(sys('enquiry_declined', 'other'), { ...ctx, viewer: 'professional' })).toBe(
      'You declined this enquiry. Reason: Other reason.',
    );
    expect(systemText(sys('professional_unavailable'), ctx)).toBe(
      "Ananya isn't taking new enquiries right now",
    );
    expect(systemText(sys('member_left'), ctx)).toBe('This member has left Tatva');
    expect(systemText(sys('enquiry_reopened'), ctx)).toBeNull();
  });

  it('shows the decline note as the professional’s words under the line', () => {
    const declined = KIT_MESSAGES.find((m) => m.kind === 'system')!;
    render(
      <>
        {renderMessage(declined, {
          ...ctx,
          counterpartFirst: 'Meera',
          declineNote: 'Moving to Jaipur.',
        })}
      </>,
    );
    expect(
      screen.getByText('Meera declined this enquiry. Reason: Fully booked right now.'),
    ).toBeTruthy();
    expect(screen.getByText('Meera: "Moving to Jaipur."')).toBeTruthy();
  });

  it('marks own sends as sending, sent and failed with retry', () => {
    const mine = KIT_MESSAGES[1]!;
    const onRetry = jest.fn();
    const { rerender } = render(<>{renderMessage(mine, { ...ctx, delivery: 'sending' })}</>);
    expect(screen.getByText('Sending')).toBeTruthy();
    rerender(<>{renderMessage(mine, { ...ctx, delivery: 'sent' })}</>);
    expect(screen.getByText(/^Sent · /)).toBeTruthy();
    rerender(<>{renderMessage(mine, { ...ctx, delivery: 'failed', onRetry })}</>);
    fireEvent.press(screen.getByRole('button', { name: 'Not sent. Tap to retry.' }));
    expect(onRetry).toHaveBeenCalledWith(mine);
  });
});

describe('Composer (51.5)', () => {
  it('sends with the button, refuses empty, and counts from 3,500', () => {
    const onSend = jest.fn();
    const { rerender } = render(
      <Composer value="" onChange={jest.fn()} onSend={onSend} placeholderName="Ananya" />,
    );
    expect(screen.getByPlaceholderText('Message Ananya')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByText('Write a message.')).toBeTruthy();
    rerender(
      <Composer
        value={'x'.repeat(3512)}
        onChange={jest.fn()}
        onSend={onSend}
        placeholderName="Ananya"
      />,
    );
    expect(screen.getByText('3,512 / 4,000')).toBeTruthy();
    rerender(
      <Composer
        value={'x'.repeat(4000)}
        onChange={jest.fn()}
        onSend={onSend}
        placeholderName="Ananya"
      />,
    );
    expect(screen.getByText('Messages can be up to 4,000 characters.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(onSend).toHaveBeenCalledWith('x'.repeat(4000));
  });

  it('keeps the draft and shows why sending is paused', () => {
    render(
      <Composer
        value="Saturday morning works for us."
        onChange={jest.fn()}
        onSend={jest.fn()}
        placeholderName="Ananya"
        notice="You're offline. Your message will stay here until you're back online."
        sendDisabled
      />,
    );
    expect(screen.getByDisplayValue('Saturday morning works for us.')).toBeTruthy();
    expect(
      screen.getByText("You're offline. Your message will stay here until you're back online."),
    ).toBeTruthy();
  });
});

describe('ConversationHeader (51.6)', () => {
  it('opens the profile from the name and shows a former member without badge or actions', () => {
    const onOpenProfile = jest.fn();
    const { rerender } = render(
      <ConversationHeader
        counterpart={KIT_PRO}
        subtitle="Interior Designer · Sethi Design Studio"
        onBack={jest.fn()}
        onOpenProfile={onOpenProfile}
        trailing={<></>}
      />,
    );
    fireEvent.press(
      screen.getByRole('link', {
        name: 'Ananya Sethi, verified, Interior Designer · Sethi Design Studio',
      }),
    );
    expect(onOpenProfile).toHaveBeenCalled();
    rerender(
      <ConversationHeader
        counterpart={{ ...KIT_PRO, is_former_member: true }}
        onBack={jest.fn()}
      />,
    );
    expect(screen.getByText('Former member')).toBeTruthy();
    expect(screen.getByText('No longer on Tatva')).toBeTruthy();
    expect(screen.queryByText('Verified')).toBeNull();
  });
});

describe('ReadOnlyFooter', () => {
  it.each([
    [
      { kind: 'declined', name: 'Meera', reenquiryDate: 'Sun 1 Nov 2026' },
      'This enquiry is closed. You can contact Meera again from Sun 1 Nov 2026.',
      'Find other professionals',
    ],
    [
      { kind: 'reenquiry', name: 'Meera' },
      'You can send Meera a new enquiry.',
      'Send a new enquiry',
    ],
    [{ kind: 'declinedByYou' }, 'You declined this enquiry. This conversation is closed.', null],
    [
      { kind: 'formerMember', viewer: 'homeowner' },
      'This member has left Tatva. You can read earlier messages.',
      null,
    ],
    [
      { kind: 'formerMember', viewer: 'professional' },
      'This person is no longer on Tatva. You can still read this conversation.',
      null,
    ],
    [
      { kind: 'unavailable', name: 'Ananya' },
      "Ananya isn't available on Tatva right now. You can read earlier messages.",
      null,
    ],
    [
      { kind: 'suspended' },
      'You can read this conversation. Sending is paused while your account is suspended.',
      null,
    ],
  ] as const)('%j', (state, text, action) => {
    wrap(<ReadOnlyFooter state={state} onAction={jest.fn()} />);
    expect(screen.getByText(text)).toBeTruthy();
    if (action) expect(screen.getByRole('button', { name: action })).toBeTruthy();
    else expect(screen.queryByRole('button')).toBeNull();
  });

  it('disables the action offline with its reason', () => {
    wrap(
      <ReadOnlyFooter
        state={{ kind: 'declined', name: 'Meera', reenquiryDate: null }}
        offline
        onAction={jest.fn()}
      />,
    );
    expect(screen.getByText('Connect to make changes.')).toBeTruthy();
  });
});

describe('PhoneNumberNotice (MSG-015)', () => {
  it('offers Edit message first and Send anyway second', () => {
    const onEdit = jest.fn();
    const onSendAnyway = jest.fn();
    wrap(<PhoneNumberNotice visible onEdit={onEdit} onSendAnyway={onSendAnyway} />);
    expect(screen.getByText('Before you share a number')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Send anyway' }));
    expect(onSendAnyway).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Edit message' }));
    expect(onEdit).toHaveBeenCalled();
  });
});

describe('DeclineSheet (ENQUIRY-006, D-P9-04)', () => {
  it('waits for a reason, needs a note for Other, and submits', async () => {
    const onSubmit = jest.fn(() => Promise.resolve('ok' as const));
    const onClose = jest.fn();
    wrap(<DeclineSheet visible firstName="Ritu" onClose={onClose} onSubmit={onSubmit} />);
    for (const label of [
      'Not a service I offer',
      'Not in my area',
      'Fully booked',
      "Project size doesn't fit",
      'Other',
    ])
      expect(screen.getByRole('radio', { name: label })).toBeTruthy();
    const submit = () => screen.getByRole('button', { name: 'Decline enquiry' });
    expect(submit().props).toMatchObject({ accessibilityState: { disabled: true } });
    fireEvent.press(screen.getByRole('radio', { name: 'Other' }));
    expect(screen.getByText('Add a note')).toBeTruthy();
    expect(submit().props).toMatchObject({ accessibilityState: { disabled: true } });
    fireEvent.changeText(screen.getByLabelText('Add a note'), 'We only take full-home projects.');
    await act(async () => {
      fireEvent.press(submit());
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledWith('other', 'We only take full-home projects.');
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps input and leaves only Close after a 409', async () => {
    wrap(
      <DeclineSheet
        visible
        firstName="Ritu"
        onClose={jest.fn()}
        onSubmit={() => Promise.resolve('already' as const)}
      />,
    );
    fireEvent.press(screen.getByRole('radio', { name: 'Fully booked' }));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Decline enquiry' }));
      await Promise.resolve();
    });
    expect(
      screen.getByText("You've already replied, so this enquiry can't be declined."),
    ).toBeTruthy();
    // The sheet's own close control and the footer's "Close" both remain; "Cancel" is gone.
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('says why it is off when offline', () => {
    wrap(
      <DeclineSheet visible firstName="Ritu" offline onClose={jest.fn()} onSubmit={jest.fn()} />,
    );
    expect(screen.getByText("You're offline. Connect to decline.")).toBeTruthy();
  });
});

describe('CallLinkSheet (P12, prompt 28.1)', () => {
  it('validates on leaving the field with one sentence for every failure', () => {
    wrap(<CallLinkSheet visible onClose={jest.fn()} onSubmit={jest.fn()} />);
    const field = screen.getByLabelText('Call link');
    fireEvent.changeText(field, 'https://wa.me/message/7XKQ2');
    fireEvent(field, 'blur');
    expect(
      screen.getByText('Use a Google Meet or Zoom link that starts with https://.'),
    ).toBeTruthy();
    fireEvent.changeText(field, 'https://us02web.zoom.us/j/84512067733?pwd=Qk9w');
    fireEvent(field, 'blur');
    expect(screen.getByText('Zoom link')).toBeTruthy();
  });

  it('pastes, sends the normalised link and closes', async () => {
    const onSubmit = jest.fn(() => Promise.resolve('ok' as const));
    const onClose = jest.fn();
    wrap(<CallLinkSheet visible onClose={onClose} onSubmit={onSubmit} />);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Paste' }));
      await Promise.resolve();
    });
    expect(screen.getByText('Google Meet link')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Send link' }));
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledWith('https://meet.google.com/qzt-hbnm-vkd');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the network, 429 and closed answers and keeps the link', async () => {
    for (const [outcome, text] of [
      ['network', "Couldn't send the link. Check your connection and try again."],
      ['quickly', "You're sending messages quickly. Wait a moment and try again."],
      ['closed', 'This conversation is closed.'],
    ] as const) {
      const view = wrap(
        <CallLinkSheet
          visible
          initialUrl="https://meet.google.com/qzt-hbnm-vkd"
          onClose={jest.fn()}
          onSubmit={() => Promise.resolve(outcome)}
        />,
      );
      expect(screen.getByRole('button', { name: 'Send new link' })).toBeTruthy();
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: 'Send new link' }));
        await Promise.resolve();
      });
      expect(screen.getByText(text)).toBeTruthy();
      expect(screen.getByDisplayValue('https://meet.google.com/qzt-hbnm-vkd')).toBeTruthy();
      view.unmount();
    }
  });

  it('is off while offline with its reason', () => {
    wrap(
      <CallLinkSheet
        visible
        offline
        initialUrl="https://meet.google.com/a"
        onClose={jest.fn()}
        onSubmit={jest.fn()}
      />,
    );
    expect(screen.getByText("You're offline. Connect to send the link.")).toBeTruthy();
  });
});

describe('CallLinkCard and the leaving dialog (P12, prompt 28.2)', () => {
  const base = {
    url: 'https://meet.google.com/abc-defg-hij',
    time: '4:52 pm',
    counterpartFirst: 'Ananya',
    onJoin: jest.fn(),
    onCopy: jest.fn(),
  };

  it('shows the host as text, Join and Copy, and the recovery line for the receiver', () => {
    render(<CallLinkCard {...base} mine={false} />);
    expect(screen.getByText('meet.google.com')).toBeTruthy();
    expect(screen.queryByText('https://meet.google.com/abc-defg-hij')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Join call' }));
    expect(base.onJoin).toHaveBeenCalled();
    expect(screen.getByText("If the link doesn't open, ask Ananya for a new one.")).toBeTruthy();
    expect(screen.getByText('Calls happen in the app you choose, outside Tatva.')).toBeTruthy();
  });

  it('waits while sending, offers Edit on the sender’s latest card, and retries a failed send', () => {
    const onRetry = jest.fn();
    const { rerender } = render(<CallLinkCard {...base} mine delivery="sending" canEdit />);
    expect(screen.getByRole('button', { name: 'Join call' }).props).toMatchObject({
      accessibilityState: { disabled: true },
    });
    rerender(<CallLinkCard {...base} mine delivery="sent" canEdit onEdit={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Edit link' })).toBeTruthy();
    rerender(<CallLinkCard {...base} mine delivery="failed" onRetry={onRetry} />);
    fireEvent.press(screen.getByRole('button', { name: 'Not sent. Tap to try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('collapses a replaced card and drops the buttons in a closed thread (QA-25)', () => {
    const { rerender } = render(<CallLinkCard {...base} mine replaced />);
    expect(screen.getByText('Call link replaced · 4:52 pm')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<CallLinkCard {...base} mine={false} replaced />);
    expect(screen.getByText('A newer call link was shared below.')).toBeTruthy();
    rerender(<CallLinkCard {...base} mine={false} closed />);
    expect(screen.getByText('meet.google.com')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join call' })).toBeNull();
  });

  it('disables Join offline with its reason', () => {
    render(<CallLinkCard {...base} mine={false} offline />);
    expect(screen.getByText('Connect to the internet to join.')).toBeTruthy();
  });

  it('names the app and shows the link before leaving Tatva', () => {
    const onOpen = jest.fn();
    wrap(
      <JoinCallDialog
        visible
        url={base.url}
        onOpen={onOpen}
        onCopy={jest.fn()}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByText("You're leaving Tatva")).toBeTruthy();
    expect(
      screen.getByText(
        "This call opens in Google Meet. Tatva isn't part of the call and can't see or record it.",
      ),
    ).toBeTruthy();
    expect(screen.getByText('meet.google.com/abc-defg-hij')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Open Google Meet' }));
    expect(onOpen).toHaveBeenCalled();
    expect(hostOf('https://us02web.zoom.us/j/1')).toBe('us02web.zoom.us');
  });
});

describe('NewMessagePill and the gallery', () => {
  it('announces new messages and the gallery renders every part', async () => {
    const onPress = jest.fn();
    render(<NewMessagePill count={1} onPress={onPress} />);
    fireEvent.press(screen.getByRole('button', { name: '1 new message' }));
    expect(onPress).toHaveBeenCalled();
    wrap(<MessagingKit toast={jest.fn()} />);
    await waitFor(() => expect(screen.getByText('Messaging (P9, P12)')).toBeTruthy());
  });
});
