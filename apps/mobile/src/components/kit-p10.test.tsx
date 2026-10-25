import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ContactBar } from './discovery/ContactBar';
import { ConversationRow } from './messaging/ConversationRow';
import { KIT_ROW } from './messaging/MessagingKit';
import { ReadOnlyFooter } from './messaging/ReadOnlyFooter';
import { MessageBubble } from './messaging/ThreadParts';
import { BlockedPersonRow, UnblockDialog } from './safety/BlockedPersonRow';
import { BlockReportSheet, type SafetyTarget } from './safety/BlockReportSheet';
import { OverflowMenu } from './safety/OverflowMenu';
import { KIT_BLOCKED } from './safety/SafetyKit';

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(() => Promise.resolve(true)) }));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), replace: jest.fn() },
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

const PERSON: SafetyTarget = { kind: 'user', first: 'Rohit' };
const MESSAGE: SafetyTarget = {
  kind: 'message',
  first: 'Rohit',
  quote: 'Send me your number now and I will come over tonight.',
};

function sheet(
  target: SafetyTarget,
  over: Partial<React.ComponentProps<typeof BlockReportSheet>> = {},
) {
  const props = {
    visible: true,
    target,
    onClose: jest.fn(),
    onReport: jest.fn(() => Promise.resolve('ok' as const)),
    onBlock: jest.fn(() => Promise.resolve('ok' as const)),
    ...over,
  };
  wrap(<BlockReportSheet {...props} />);
  return props;
}
const press = async (name: string) => {
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name }));
    await Promise.resolve();
  });
};
const disabled = (name: string) =>
  (screen.getByRole('button', { name }).props as { accessibilityState?: { disabled?: boolean } })
    .accessibilityState?.disabled === true;

describe('A-22 Block and report (P10)', () => {
  it('opens on step 1 for a person, with report and block rows', () => {
    sheet(PERSON);
    expect(screen.getByText('Block or report')).toBeTruthy();
    expect(screen.getByText('Report Rohit')).toBeTruthy();
    expect(screen.getByText('Tell Tatva about a problem')).toBeTruthy();
    expect(screen.getByText('Block Rohit')).toBeTruthy();
    expect(screen.getByText('Stop messages between you')).toBeTruthy();
  });

  it('shows an already blocked person as Blocked, not as a control (C-21)', () => {
    sheet({ kind: 'user', first: 'Rohit', alreadyBlocked: true });
    expect(screen.getByText('Blocked')).toBeTruthy();
    expect(screen.getByText('Manage in Account, Blocked people')).toBeTruthy();
    expect(screen.queryByText('Block Rohit')).toBeNull();
  });

  it('lists the six reasons in the fixed order and validates on tap', async () => {
    const props = sheet(PERSON);
    fireEvent.press(screen.getByText('Report Rohit'));
    expect(screen.getByText('Report Rohit')).toBeTruthy();
    expect(screen.getByText("What's the problem?")).toBeTruthy();
    expect(
      screen
        .getAllByRole('radio')
        .map((r) => (r.props as { accessibilityLabel?: string }).accessibilityLabel),
    ).toEqual([
      'Spam',
      'Abuse or harassment',
      'Fake or misleading',
      'Copyright',
      'Inappropriate content',
      'Something else',
    ]);
    expect(screen.getByText("The person won't know who reported them.")).toBeTruthy();
    expect(disabled('Send report')).toBe(false);
    await press('Send report');
    expect(screen.getByText('Choose a reason.')).toBeTruthy();
    expect(props.onReport).not.toHaveBeenCalled();
  });

  it('needs a note for Something else and sends with Also block (SRS rules 13 and 14)', async () => {
    const props = sheet(PERSON);
    fireEvent.press(screen.getByText('Report Rohit'));
    fireEvent.press(screen.getByRole('radio', { name: 'Something else' }));
    await press('Send report');
    expect(screen.getByText('Add a few words about what happened.')).toBeTruthy();
    expect(props.onReport).not.toHaveBeenCalled();
    fireEvent.changeText(
      screen.getByLabelText('Anything else we should know?'),
      '  He asked for my number three times.  ',
    );
    fireEvent.press(screen.getByRole('checkbox', { name: 'Also block Rohit' }));
    await press('Send report');
    expect(props.onReport).toHaveBeenCalledWith(
      'other',
      'He asked for my number three times.',
      true,
    );
    expect(props.onClose).toHaveBeenCalled();
  });

  it('opens a message on the report step with its quote and the staff line, no Also block', () => {
    sheet(MESSAGE);
    expect(screen.getByText('Report this message')).toBeTruthy();
    expect(screen.getByText(MESSAGE.quote)).toBeTruthy();
    expect(
      screen.getByText('Our team may read the reported messages to review this.'),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('titles projects and photos and shows what is reported', () => {
    sheet({ kind: 'portfolio_project', first: 'Rohit', title: 'Compact modular kitchen' });
    expect(screen.getByText('Report this project')).toBeTruthy();
    expect(screen.getByText('Compact modular kitchen')).toBeTruthy();
  });

  it('titles a photo', () => {
    sheet({ kind: 'portfolio_image', first: 'Rohit', caption: 'Breakfast counter' });
    expect(screen.getByText('Report this photo')).toBeTruthy();
    expect(screen.getByText('Breakfast counter')).toBeTruthy();
  });

  it('shows the counter from 900 and the limit at 1,000', () => {
    sheet(MESSAGE);
    const field = screen.getByLabelText('Anything else we should know?');
    fireEvent.changeText(field, 'x'.repeat(899));
    expect(screen.queryByText('899 / 1,000')).toBeNull();
    fireEvent.changeText(field, 'x'.repeat(950));
    expect(screen.getByText('950 / 1,000')).toBeTruthy();
    fireEvent.changeText(field, 'x'.repeat(1200));
    expect(screen.getByText('1,000 / 1,000')).toBeTruthy();
    expect(screen.getByText('1,000 characters is the limit.')).toBeTruthy();
  });

  it('withdraws the form after a 409 and leaves Close', async () => {
    sheet(MESSAGE, { onReport: jest.fn(() => Promise.resolve('already' as const)) });
    fireEvent.press(screen.getByRole('radio', { name: 'Spam' }));
    await press('Send report');
    expect(screen.getByText("You've already reported this.")).toBeTruthy();
    expect(screen.getByText('Our team is reviewing it.')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    // The footer's Close beside the sheet's own close icon; Send report is gone.
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
  });

  it('says a target is gone (422)', async () => {
    sheet(MESSAGE, { onReport: jest.fn(() => Promise.resolve('gone' as const)) });
    fireEvent.press(screen.getByRole('radio', { name: 'Spam' }));
    await press('Send report');
    expect(screen.getByText('This is no longer available.')).toBeTruthy();
  });

  it('keeps the input after a server failure and tries again', async () => {
    const onReport = jest
      .fn()
      .mockResolvedValueOnce('failed' as const)
      .mockResolvedValueOnce('ok' as const);
    const props = sheet(MESSAGE, { onReport });
    fireEvent.press(screen.getByRole('radio', { name: 'Copyright' }));
    await press('Send report');
    expect(screen.getByText("We couldn't send your report.")).toBeTruthy();
    expect(screen.getByText('Nothing was submitted. Try again.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Copyright' }).props.accessibilityState).toMatchObject(
      {
        checked: true,
      },
    );
    await press('Try again');
    expect(onReport).toHaveBeenCalledTimes(2);
    expect(props.onClose).toHaveBeenCalled();
  });

  it('turns sending off at the daily limit, with support only when it exists', async () => {
    const onContactSupport = jest.fn();
    sheet(MESSAGE, {
      onReport: jest.fn(() => Promise.resolve('limit' as const)),
      onContactSupport,
    });
    fireEvent.press(screen.getByRole('radio', { name: 'Spam' }));
    await press('Send report');
    expect(screen.getByText("You've sent several reports today.")).toBeTruthy();
    expect(screen.getByText('Try again tomorrow or contact support.')).toBeTruthy();
    expect(screen.getByText('You can send this tomorrow.')).toBeTruthy();
    expect(disabled('Send report')).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: 'Contact support' }));
    expect(onContactSupport).toHaveBeenCalled();
  });

  it('says why sending is off while offline', () => {
    sheet(MESSAGE, { offline: true });
    expect(disabled('Send report')).toBe(true);
    expect(screen.getByText("You're offline. Connect to send this.")).toBeTruthy();
  });

  it('blocks from the in-sheet step with its four consequences (C-2)', async () => {
    const props = sheet(PERSON);
    fireEvent.press(screen.getByText('Block Rohit'));
    expect(screen.getByText('Block Rohit?')).toBeTruthy();
    for (const line of [
      "You won't be able to message each other.",
      'Your conversation stays readable but closed.',
      "You won't see each other in Discover.",
      "Rohit won't be told.",
    ])
      expect(screen.getByText(line)).toBeTruthy();
    await press('Block Rohit');
    expect(props.onBlock).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it('keeps the block step at the block limit', async () => {
    sheet(PERSON, { onBlock: jest.fn(() => Promise.resolve('limit' as const)) });
    fireEvent.press(screen.getByText('Block Rohit'));
    await press('Block Rohit');
    expect(screen.getByText("You've blocked several people today.")).toBeTruthy();
    expect(screen.getByText('Try again tomorrow.')).toBeTruthy();
    expect(disabled('Block Rohit')).toBe(true);
  });

  it('renders a quote with markup as plain text (10 T-11)', () => {
    sheet({ kind: 'message', first: 'Rohit', quote: '<b>bold</b> *star*' });
    expect(screen.getByText('<b>bold</b> *star*')).toBeTruthy();
  });
});

describe('blocked and hidden states on host parts (P10)', () => {
  it('the blocked footer reads the same for both people (C-1)', () => {
    wrap(<ReadOnlyFooter state={{ kind: 'blocked' }} />);
    expect(screen.getByText("You can't message this person.")).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('an inbox row shows the Blocked pill in place of the preview', () => {
    wrap(
      <ConversationRow
        conversation={{ ...KIT_ROW, read_only_reason: 'blocked', can_send: false }}
        onPress={jest.fn()}
      />,
    );
    expect(screen.getByText('Blocked')).toBeTruthy();
    expect(screen.queryByText('Which rooms get the morning light?')).toBeNull();
  });

  it('a hidden message reads under review or removed (SRS C-27)', () => {
    const { rerender } = wrap(
      <MessageBubble text="" mine={false} hidden hiddenState="under_review" />,
    );
    expect(screen.getByText('This message is under review.')).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <MessageBubble text="" mine={false} hidden hiddenState="removed" />
      </SafeAreaProvider>,
    );
    expect(screen.getByText('This message was removed by Tatva.')).toBeTruthy();
  });

  it('a reported message says so under the bubble', () => {
    wrap(<MessageBubble text="Send me your number." mine={false} reportedByMe />);
    expect(screen.getByText('You reported this message.')).toBeTruthy();
  });

  it('the contact bar is off across a block with the neutral line (D-P10-21)', () => {
    const onMessage = jest.fn();
    wrap(<ContactBar firstName="Kavya" state="blocked" onMessage={onMessage} />);
    expect(screen.getByText("You can't contact this professional.")).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Message Kavya/ }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });
});

describe('Blocked people parts and the overflow (P10)', () => {
  it('names a person, marks a homeowner, and unblocks', () => {
    const onUnblock = jest.fn();
    wrap(<BlockedPersonRow person={KIT_BLOCKED[1]!} onUnblock={onUnblock} />);
    expect(screen.getByText('Sunita')).toBeTruthy();
    expect(screen.getByText('Homeowner')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Unblock Sunita' }));
    expect(onUnblock).toHaveBeenCalled();
  });

  it('turns Unblock off offline with the reason', () => {
    wrap(<BlockedPersonRow person={KIT_BLOCKED[0]!} offline onUnblock={jest.fn()} />);
    expect(screen.getByText('Connect to make changes.')).toBeTruthy();
    expect(screen.queryByText('Homeowner')).toBeNull();
  });

  it('confirms an unblock with the consequence (SAFETY-004)', () => {
    const onConfirm = jest.fn();
    wrap(
      <UnblockDialog
        visible
        name="Rohit"
        submitting={false}
        onConfirm={onConfirm}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByText('Unblock Rohit?')).toBeTruthy();
    expect(
      screen.getByText("You'll be able to message each other again. They won't be told."),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Unblock' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('closes the overflow before running an item', () => {
    const onClose = jest.fn();
    const onPress = jest.fn();
    wrap(
      <OverflowMenu
        visible
        title="More options"
        onClose={onClose}
        items={[{ label: 'Block or report', onPress }]}
      />,
    );
    fireEvent.press(screen.getByText('Block or report'));
    expect(onClose).toHaveBeenCalled();
    expect(onPress).toHaveBeenCalled();
  });
});
