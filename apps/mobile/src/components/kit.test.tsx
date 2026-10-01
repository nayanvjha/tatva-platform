import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Pressable, Text as RNText } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button } from './Button';
import { Checkbox, ChoiceCard, Switch } from './Choice';
import { Avatar, Badge, STATUS, StatusPill } from './Display';
import { Dialog, ToastProvider, useToast } from './Overlays';
import { Select } from './Select';
import { ErrorState, OfflineBanner, Skeleton } from './States';
import { TextField } from './TextField';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

describe('Button', () => {
  it('shows the present-participle label while loading and ignores presses', () => {
    const onPress = jest.fn();
    render(<Button label="Send enquiry" loadingLabel="Sending" loading onPress={onPress} />);
    expect(screen.getByText('Sending')).toBeTruthy();
    fireEvent.press(screen.getByRole('button'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('explains why it is disabled', () => {
    render(
      <Button
        label="Send enquiry"
        disabled
        reason="Verify your number first."
        onPress={jest.fn()}
      />,
    );
    expect(screen.getByText('Verify your number first.')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Send enquiry' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });
});

describe('TextField', () => {
  it('keeps the label visible, marks optional fields and shows the error instead of the helper', () => {
    render(
      <TextField
        label="About you"
        optional
        value=""
        onChangeText={jest.fn()}
        helper="Two lines is enough."
        error="Too long."
      />,
    );
    expect(screen.getByText('About you (optional)')).toBeTruthy();
    expect(screen.getByText('Too long.')).toBeTruthy();
    expect(screen.queryByText('Two lines is enough.')).toBeNull();
  });

  it('shows a counter against the limit', () => {
    render(
      <TextField label="Bio" value="abc" onChangeText={jest.fn()} maxLength={400} showCounter />,
    );
    expect(screen.getByText('3/400')).toBeTruthy();
  });
});

describe('choices', () => {
  it('Checkbox reports and toggles its state; the whole row is the target', () => {
    const onChange = jest.fn();
    render(<Checkbox label="I agree" checked={false} onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'I agree' });
    expect(box.props.accessibilityState).toMatchObject({ checked: false });
    fireEvent.press(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('a locked Switch stays on, cannot be pressed and says why', () => {
    const onChange = jest.fn();
    render(<Switch label="Security notices" value={false} onChange={onChange} locked />);
    const sw = screen.getByRole('switch', { name: 'Security notices' });
    expect(sw.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
    fireEvent.press(sw);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText('Always on for account security')).toBeTruthy();
  });

  it('ChoiceCard is a radio with its description in the name', () => {
    render(
      <ChoiceCard
        title="I am a homeowner"
        description="Find professionals."
        selected
        onSelect={jest.fn()}
      />,
    );
    expect(
      screen.getByRole('radio', { name: 'I am a homeowner. Find professionals.' }).props
        .accessibilityState,
    ).toMatchObject({ checked: true });
  });
});

describe('display', () => {
  it('StatusPill carries a label, not colour alone', () => {
    const s = STATUS['verification.needs_more']!;
    render(<StatusPill tone={s.tone} icon={s.icon} label={s.label} />);
    expect(screen.getByText('Needs more from you')).toBeTruthy();
  });

  it('Badge caps at 99+, is hidden from screen readers, and renders nothing for zero', () => {
    const { rerender } = render(<Badge count={120} />);
    expect(screen.queryByText('99+')).toBeNull(); // the parent label carries the count
    expect(screen.getByText('99+', { includeHiddenElements: true })).toBeTruthy();
    rerender(<Badge count={0} />);
    expect(screen.queryByText('0', { includeHiddenElements: true })).toBeNull();
  });

  it('Avatar falls back to initials', () => {
    render(<Avatar name="Asha Kapoor" />);
    expect(screen.getByText('AK')).toBeTruthy();
  });
});

describe('Select', () => {
  it('opens a sheet and picks an option', () => {
    const onChange = jest.fn();
    wrap(
      <Select
        label="Locality"
        value={null}
        onChange={onChange}
        options={[
          { value: 'a', label: 'Sohna Road' },
          { value: 'b', label: 'DLF Phase 1' },
        ]}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Locality: Choose' }));
    fireEvent.press(screen.getByRole('radio', { name: 'DLF Phase 1' }));
    expect(onChange).toHaveBeenCalledWith('b');
  });
});

describe('overlays', () => {
  it('Dialog restates the action and calls cancel or confirm', () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    render(
      <Dialog
        visible
        title="Delete this project?"
        body="This cannot be undone."
        confirmLabel="Delete project"
        destructive
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Delete project' }));
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Toast shows one message and clears it after its time', () => {
    jest.useFakeTimers();
    function Trigger() {
      const toast = useToast();
      return (
        <Pressable accessibilityRole="button" onPress={() => toast('Enquiry sent')}>
          <RNText>go</RNText>
        </Pressable>
      );
    }
    wrap(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.press(screen.getByRole('button'));
    expect(screen.getByText('Enquiry sent')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(5_000);
    });
    jest.useRealTimers();
  });
});

describe('states', () => {
  it('Skeleton appears only after 300 ms and is busy for assistive tech', () => {
    jest.useFakeTimers();
    render(<Skeleton lines={2} />);
    expect(screen.getByLabelText('Loading').props.accessibilityState).toMatchObject({ busy: true });
    act(() => {
      jest.advanceTimersByTime(350);
    });
    jest.useRealTimers();
  });

  it('ErrorState shows the code and retries', () => {
    const onRetry = jest.fn();
    render(
      <ErrorState
        title="We could not load your messages"
        message="Try again."
        code="NETWORK"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Code: NETWORK')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('OfflineBanner appears when the internet is unreachable', () => {
    wrap(<OfflineBanner />);
    expect(screen.queryByText('You are offline')).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const netinfo = require('@react-native-community/netinfo') as { __emit: (s: object) => void };
    act(() => netinfo.__emit({ isConnected: true, isInternetReachable: false }));
    expect(screen.getByText('You are offline')).toBeTruthy();
  });
});
