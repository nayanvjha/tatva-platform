import type { Notification } from '@tatva/contracts';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { noticeTime } from '@/lib/dates';
import { bellLabel } from '@/lib/notifications';
import { A08, A13, A19 } from './notifications/copy';
import {
  A08Sheet,
  AlwaysOnRow,
  alwaysOnLabels,
  ChoiceRow,
  NotificationRow,
  noticeSide,
  PushOffBanner,
  PushStatusRow,
  RolePromptDialog,
} from './notifications/NotificationKit';

/** P11 notification kit (phase 6.5): one test per drawn state, Android and iPhone where they differ. */
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() } }));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

const NOW = new Date('2026-10-26T10:00:00Z'); // 3:30 pm IST
const notice = (over: Partial<Notification> = {}): Notification => ({
  id: '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d',
  event_code: 'NTF-17',
  event_group: 'messages',
  title: 'Meera Shah sent you a message.',
  body: null,
  deep_link: '/messages/0b5e8a52-7c1d-4f7e-9d4a-2a1b3c4d5e6f',
  entity_type: 'conversation',
  entity_id: '0b5e8a52-7c1d-4f7e-9d4a-2a1b3c4d5e6f',
  read_at: null,
  created_at: '2026-10-26T06:42:00Z', // 12:12 pm IST
  stale: false,
  ...over,
});

describe('times (C-15)', () => {
  it('reads "12:12 pm" today and "Sat 3 Oct" earlier, in IST, with no "Yesterday"', () => {
    expect(noticeTime('2026-10-26T06:42:00Z', NOW)).toBe('12:12 pm');
    expect(noticeTime('2026-10-25T06:42:00Z', NOW)).toBe('Sun 25 Oct');
    expect(noticeTime('2026-10-03T06:42:00Z', NOW)).toBe('Sat 3 Oct');
    expect(noticeTime('2025-10-03T06:42:00Z', NOW)).toBe('Fri 3 Oct 2025');
  });
});

describe('NotificationRow', () => {
  it('unread: the dot, the hidden word and the row name', () => {
    wrap(<NotificationRow notice={notice()} onPress={jest.fn()} now={NOW} />);
    expect(
      screen.getByRole('button', { name: 'Unread. Meera Shah sent you a message. 12:12 pm' }),
    ).toBeTruthy();
    expect(screen.getByText(A13.unread, { includeHiddenElements: true })).toBeTruthy();
  });

  it('read: no dot and no "Unread" in the name', () => {
    wrap(
      <NotificationRow
        notice={notice({ read_at: '2026-10-26T07:00:00Z', body: 'Thursday works.' })}
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    expect(screen.queryByText(A13.unread, { includeHiddenElements: true })).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Meera Shah sent you a message. Thursday works. 12:12 pm',
      }),
    ).toBeTruthy();
  });

  it('stale: the stored text gives way to the stale lines', () => {
    wrap(<NotificationRow notice={notice({ stale: true })} onPress={jest.fn()} now={NOW} />);
    expect(screen.getByText(A13.staleTitle)).toBeTruthy();
    expect(screen.getByText(A13.staleRow)).toBeTruthy();
    expect(screen.queryByText('Meera Shah sent you a message.')).toBeNull();
  });

  it('long content is clamped to two lines and stays plain text', () => {
    const long = 'A <b>very</b> long title '.repeat(10);
    wrap(
      <NotificationRow
        notice={notice({ title: long, body: 'https://example.com' })}
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    const title = screen.getByText(long);
    expect(title.props.numberOfLines).toBe(2);
    expect(screen.getByText('https://example.com').props.numberOfLines).toBe(2);
  });

  it('dual role: the tag says which role a notice belongs to', () => {
    wrap(
      <NotificationRow
        notice={notice({
          event_code: 'NTF-10',
          event_group: 'verification',
          deep_link: '/pro/verification',
        })}
        onPress={jest.fn()}
        dualRole
        now={NOW}
      />,
    );
    expect(screen.getByText('Professional')).toBeTruthy();
    expect(
      noticeSide({ event_code: 'NTF-18', event_group: 'messages', deep_link: '/messages/x' }),
    ).toBe('homeowner');
    expect(
      noticeSide({ event_code: 'NTF-17', event_group: 'messages', deep_link: '/messages/x' }),
    ).toBeNull();
  });

  it('200 percent text (A11Y-21): nothing caps font scaling, so long text wraps to two lines', () => {
    wrap(
      <NotificationRow
        notice={notice({ body: 'Thursday works.' })}
        onPress={jest.fn()}
        now={NOW}
      />,
    );
    for (const t of [
      screen.getByText('Meera Shah sent you a message.'),
      screen.getByText('Thursday works.'),
    ]) {
      expect(t.props.allowFontScaling).not.toBe(false);
      expect(t.props.maxFontSizeMultiplier).toBeUndefined();
    }
  });

  it('a tap calls onPress', () => {
    const onPress = jest.fn();
    wrap(<NotificationRow notice={notice()} onPress={onPress} now={NOW} />);
    fireEvent.press(screen.getByRole('button'));
    expect(onPress).toHaveBeenCalled();
  });
});

describe('A-08', () => {
  it.each(['homeowner', 'professional'] as const)(
    '%s: title, reasons, promise and both actions',
    (side) => {
      const onAllow = jest.fn();
      const onNotNow = jest.fn();
      wrap(<A08Sheet visible side={side} onAllow={onAllow} onNotNow={onNotNow} />);
      expect(screen.getByText(A08.title[side])).toBeTruthy();
      for (const r of A08.reasons[side]) expect(screen.getByText(r)).toBeTruthy();
      expect(screen.getByText(A08.promise)).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: A08.allow }));
      fireEvent.press(screen.getByRole('button', { name: A08.notNow }));
      expect(onAllow).toHaveBeenCalled();
      expect(onNotNow).toHaveBeenCalled();
    },
  );

  it('loading says "Turning on"; offline turns the action off with the reason', () => {
    const { rerender } = wrap(
      <A08Sheet visible side="homeowner" allowing onAllow={jest.fn()} onNotNow={jest.fn()} />,
    );
    expect(screen.getByText(A08.allowing)).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <A08Sheet visible side="homeowner" offline onAllow={jest.fn()} onNotNow={jest.fn()} />
      </SafeAreaProvider>,
    );
    expect(screen.getByText(A08.offline)).toBeTruthy();
  });

  it('denied: sends the member to the phone settings', () => {
    const onOpenSettings = jest.fn();
    wrap(
      <A08Sheet
        visible
        side="professional"
        denied
        onAllow={jest.fn()}
        onNotNow={jest.fn()}
        onOpenSettings={onOpenSettings}
      />,
    );
    expect(screen.getByText(A08.deniedTitle)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: A08.openSettings }));
    expect(onOpenSettings).toHaveBeenCalled();
  });
});

describe('A-19 parts', () => {
  it.each(['android', 'ios'] as const)(
    'status row on %s: On, Off with Turn on, Blocked with settings',
    (os) => {
      const original = Platform.OS;
      Object.defineProperty(Platform, 'OS', { get: () => os, configurable: true });
      try {
        const onTurnOn = jest.fn();
        const onOpenSettings = jest.fn();
        const { rerender } = wrap(<PushStatusRow status="on" onTurnOn={onTurnOn} />);
        expect(screen.getByText(A19.on)).toBeTruthy();
        rerender(
          <SafeAreaProvider initialMetrics={metrics}>
            <PushStatusRow status="off" onTurnOn={onTurnOn} />
          </SafeAreaProvider>,
        );
        fireEvent.press(screen.getByRole('button', { name: A19.turnOn }));
        expect(onTurnOn).toHaveBeenCalled();
        rerender(
          <SafeAreaProvider initialMetrics={metrics}>
            <PushStatusRow status="blocked" onTurnOn={onTurnOn} onOpenSettings={onOpenSettings} />
          </SafeAreaProvider>,
        );
        expect(screen.getByText(A19.blockedLine)).toBeTruthy();
        fireEvent.press(screen.getByRole('button', { name: A19.openSettings }));
        expect(onOpenSettings).toHaveBeenCalled();
      } finally {
        Object.defineProperty(Platform, 'OS', { get: () => original, configurable: true });
      }
    },
  );

  it('choice row: on, saving, saved and failed', () => {
    const onChange = jest.fn();
    const { rerender } = wrap(<ChoiceRow side="homeowner" enabled onChange={onChange} />);
    fireEvent.press(screen.getByRole('switch', { name: A19.messages.homeowner.label }));
    expect(onChange).toHaveBeenCalledWith(false);
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ChoiceRow side="homeowner" enabled={false} onChange={onChange} saved />
      </SafeAreaProvider>,
    );
    expect(screen.getByText(A19.saved)).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <ChoiceRow side="professional" enabled onChange={onChange} saving error={A19.saveFailed} />
      </SafeAreaProvider>,
    );
    expect(
      screen.getByRole('switch', { name: A19.messages.professional.label }).props
        .accessibilityState,
    ).toMatchObject({ busy: true });
    expect(screen.getByText(A19.saveFailed)).toBeTruthy();
  });

  it.each([
    ['never_asked', A19.neverAsked],
    ['push_off', A19.pushOff],
    ['offline', A19.offline],
    ['suspended', A19.suspended],
  ] as const)('choice row disabled (%s) says why', (reason, text) => {
    wrap(<ChoiceRow side="homeowner" enabled onChange={jest.fn()} disabled={reason} />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByRole('switch').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('always-on rows: no switch, a lock, and a tap explains', () => {
    const onPress = jest.fn();
    wrap(<AlwaysOnRow label={A19.locked.security} onPress={onPress} />);
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.press(screen.getByLabelText('Sign-in and security, always on'));
    expect(onPress).toHaveBeenCalled();
    expect(alwaysOnLabels({ homeowner: true, professional: false })).toEqual([
      A19.locked.security,
      A19.locked.account,
    ]);
    expect(alwaysOnLabels({ homeowner: false, professional: true })).toEqual([
      A19.locked.proStanding,
      A19.locked.proSecurity,
    ]);
    expect(alwaysOnLabels({ homeowner: true, professional: true })).toContain(
      A19.locked.dualVerification,
    );
  });
});

describe('role prompt, push-off banner and the bell', () => {
  it('asks to switch and confirms', () => {
    const onConfirm = jest.fn();
    wrap(<RolePromptDialog visible to="professional" onConfirm={onConfirm} onCancel={jest.fn()} />);
    expect(screen.getByText('Switch to Professional to open this?')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Switch to Professional' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('push off banner has "Turn on"', () => {
    const onTurnOn = jest.fn();
    wrap(<PushOffBanner onTurnOn={onTurnOn} />);
    expect(screen.getByText(A13.pushOff)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: A13.turnOn }));
    expect(onTurnOn).toHaveBeenCalled();
  });

  it('bell label and caps (D-P11-10)', () => {
    expect(bellLabel(0)).toBe('Notifications');
    expect(bellLabel(3)).toBe('Notifications, 3 unread');
    expect(bellLabel(120)).toBe('Notifications, 99+ unread');
  });
});
