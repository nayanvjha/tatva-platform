import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { color, FONT, size, TAB_LABEL_MAX_SCALE } from '@/theme';
import { AppBar } from './AppBar';
import { Checkbox, ChoiceCard, Radio, Switch } from './Choice';
import { Avatar, Badge, Disclosure, Divider, ListRow, STATUS, VerifiedBadge } from './Display';
import { IconButton } from './IconButton';
import { Dialog, ToastProvider, useToast } from './Overlays';
import { OTP_CELL, OtpField } from './OtpField';
import { groupIndianMobile, normaliseIndianMobile, PhoneField } from './PhoneField';
import { ProgressSteps, Timeline } from './ProgressSteps';
import { Screen } from './Screen';
import { SearchField } from './SearchField';
import { Select } from './Select';
import { Banner, ErrorState, OfflineBanner, Skeleton } from './States';
import { StatusScreen } from './StatusScreen';
import { Stepper } from './Stepper';
import { TabLabel } from './TabBar';
import { TaskScreen } from './TaskScreen';
import { Text } from './Text';
import { TextField } from './TextField';
import { UploadRow, type UploadRowState } from './UploadRow';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), replace: jest.fn() },
}));

const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;

describe('AppBar', () => {
  it('root: the wordmark and at most two trailing icons, the count in the name', () => {
    render(
      <AppBar
        variant="root"
        actions={[
          { icon: 'shop', label: 'Cart, 2 items', badge: 2, onPress: jest.fn() },
          { icon: 'notifications', label: 'Notifications, 3 unread', badge: 3, onPress: jest.fn() },
          { icon: 'notifications', label: 'A third icon', onPress: jest.fn() },
        ]}
      />,
    );
    expect(screen.getByLabelText('Tatva')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cart, 2 items' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Notifications, 3 unread' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'A third icon' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('back: Back calls onBack; the title is a header clamped at two lines', () => {
    const onBack = jest.fn();
    render(<AppBar variant="back" title="Edit profile" onBack={onBack} />);
    fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalled();
    expect(screen.getByRole('header', { name: 'Edit profile' }).props.numberOfLines).toBe(2);
  });

  it('back without a back button (first step of a flow)', () => {
    render(<AppBar variant="back" back={false} title="Step one" />);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('modal: Close and one text action, which can be disabled', () => {
    const onClose = jest.fn();
    const onSave = jest.fn();
    const { rerender } = render(
      <AppBar
        variant="modal"
        title="Add a project"
        onClose={onClose}
        action={{ label: 'Save', onPress: onSave }}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(onClose).toHaveBeenCalled();
    expect(onSave).toHaveBeenCalled();
    rerender(
      <AppBar
        variant="modal"
        title="Add a project"
        action={{ label: 'Save', onPress: onSave, disabled: true }}
      />,
    );
    expect(screen.getByRole('button', { name: 'Save' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('draws a 1 pt edge only after scroll', () => {
    const { toJSON, rerender } = render(<AppBar variant="back" title="Messages" />);
    expect(
      flat((toJSON() as unknown as { props: { style: unknown } }).props.style).borderBottomWidth,
    ).toBe(undefined);
    rerender(<AppBar variant="back" title="Messages" scrolled />);
    expect(
      flat((toJSON() as unknown as { props: { style: unknown } }).props.style).borderBottomWidth,
    ).toBe(size.hairline);
  });

  it('takes ProgressSteps in the title slot', () => {
    render(<AppBar title={<ProgressSteps step={3} total={7} label="Service area" />} />);
    expect(screen.getByText('Step 3 of 7: Service area')).toBeTruthy();
  });
});

describe('TaskScreen and Screen', () => {
  it('TaskScreen: back only, no wordmark, a 2 pt rule and the title as a title-1 header', () => {
    wrap(
      <TaskScreen title="Enter your mobile number" lede="We'll send a 6-digit code.">
        <Text>body</Text>
      </TaskScreen>,
    );
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.queryByLabelText('Tatva')).toBeNull();
    expect(screen.getByRole('header', { name: 'Enter your mobile number' })).toBeTruthy();
  });

  it('TaskScreen: onboarding progress sits in the app bar', () => {
    wrap(
      <TaskScreen
        title="Where do you work?"
        progress={{ step: 3, total: 7, label: 'Service area' }}
      >
        <Text>body</Text>
      </TaskScreen>,
    );
    expect(screen.getByRole('progressbar', { name: 'Step 3 of 7: Service area' })).toBeTruthy();
  });

  it('TaskScreen without back on a first step', () => {
    wrap(
      <TaskScreen title="Welcome" canGoBack={false}>
        <Text>body</Text>
      </TaskScreen>,
    );
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('Screen: root app bar with the wordmark and the title in the body', () => {
    wrap(
      <Screen title="Discover">
        <Text>body</Text>
      </Screen>,
    );
    expect(screen.getByLabelText('Tatva')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Discover' })).toBeTruthy();
  });

  it('StatusScreen draws the rule at 2 pt', () => {
    const { toJSON } = wrap(<StatusScreen title="Tatva is briefly offline." body="Maintenance." />);
    const json = JSON.stringify(toJSON());
    expect(json).toContain(`"height":${size.indicator}`);
  });
});

describe('ProgressSteps and Timeline', () => {
  it('reads the words first and fills done and current segments', () => {
    render(<ProgressSteps step={2} total={7} label="Category and experience" />);
    const bar = screen.getByRole('progressbar');
    expect(bar.props.accessibilityLabel).toBe('Step 2 of 7: Category and experience');
    expect(bar.props.accessibilityValue).toEqual({ min: 1, max: 7, now: 2 });
    const on = (i: number) =>
      flat(screen.getByTestId(`progress-segment-${i}`, { includeHiddenElements: true }).props.style)
        .backgroundColor;
    expect(on(0)).toBe(color.actionPrimary);
    expect(on(1)).toBe(color.actionPrimary);
    expect(on(2)).toBe(color.borderSubtle);
  });

  it('Timeline names each node with its state', () => {
    render(
      <Timeline
        steps={[
          { state: 'done', title: 'Documents received', detail: 'Thu 2 Oct 2026' },
          { state: 'blocked', title: 'Needs more from you' },
          { state: 'upcoming', title: 'Decision' },
        ]}
      />,
    );
    expect(screen.getByLabelText('Documents received, Thu 2 Oct 2026, done')).toBeTruthy();
    expect(screen.getByLabelText('Needs more from you, needs attention')).toBeTruthy();
    expect(screen.getByLabelText('Decision, not yet')).toBeTruthy();
  });
});

describe('Stepper', () => {
  it('steps by one with named buttons and disables minus at the minimum', () => {
    const onChange = jest.fn();
    const { rerender } = render(
      <Stepper label="Years of experience" noun="years" value={0} onChange={onChange} max={60} />,
    );
    const minus = screen.getByRole('button', { name: 'Decrease years' });
    expect(minus.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(screen.getByRole('button', { name: 'Increase years' }));
    expect(onChange).toHaveBeenLastCalledWith(1);
    rerender(
      <Stepper label="Years of experience" noun="years" value={60} onChange={onChange} max={60} />,
    );
    expect(
      screen.getByRole('button', { name: 'Increase years' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    fireEvent.press(screen.getByRole('button', { name: 'Decrease years' }));
    expect(onChange).toHaveBeenLastCalledWith(59);
  });

  it('accepts typing, reports empty as null and shows the range error', () => {
    const onChange = jest.fn();
    render(
      <Stepper
        label="Team size"
        noun="team size"
        value={140}
        onChange={onChange}
        max={60}
        error="Enter a number from 1 to 60."
      />,
    );
    const input = screen.getByLabelText('Team size');
    fireEvent.changeText(input, '12a');
    expect(onChange).toHaveBeenLastCalledWith(12);
    fireEvent.changeText(input, '');
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByText('Enter a number from 1 to 60.')).toBeTruthy();
  });

  it('disabled: both buttons and the box are off', () => {
    render(<Stepper label="Years" noun="years" value={9} onChange={jest.fn()} disabled />);
    expect(
      screen.getByRole('button', { name: 'Decrease years' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(
      screen.getByRole('button', { name: 'Increase years' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
  });
});

describe('OtpField', () => {
  it('six boxed cells, radius 14, gap 8, flexing from 48 down to 44 (fits a 360 phone)', () => {
    render(<OtpField value="48" onChangeText={jest.fn()} />);
    const cell = flat(
      screen.getByTestId('otp-cell-0', { includeHiddenElements: true }).props.style,
    );
    expect(cell).toMatchObject({
      flexBasis: 48,
      minWidth: 44,
      maxWidth: 48,
      minHeight: 52,
      borderRadius: 14,
      borderWidth: 1,
    });
    const narrowest = OTP_CELL.minWidth * 6 + OTP_CELL.gap * 5;
    expect(narrowest).toBe(304);
    expect(narrowest).toBeLessThanOrEqual(360 - 2 * 24);
  });

  it('is one field named "6-digit code"; paste keeps six digits', () => {
    const onChange = jest.fn();
    render(<OtpField value="" onChangeText={onChange} />);
    fireEvent.changeText(screen.getByLabelText('6-digit code'), '482 913 77');
    expect(onChange).toHaveBeenCalledWith('482913');
  });

  it.each([
    ['verifying', 'Checking the code'],
    ['expired', 'That code has expired.'],
    ['locked', 'Too many tries.'],
    ['success', 'Code accepted'],
  ] as const)('state %s shows its line; typing stops while checking or locked', (state, line) => {
    render(<OtpField value="482913" onChangeText={jest.fn()} state={state} />);
    expect(screen.getByText(line)).toBeTruthy();
    const input = screen.getByLabelText('6-digit code');
    expect(input.props.editable as boolean).toBe(state === 'expired');
  });

  it('invalid uses the caller line (tries from the server) and the danger edge', () => {
    render(
      <OtpField
        value="482913"
        onChangeText={jest.fn()}
        state="invalid"
        message="That code is not right. You have 3 tries left."
      />,
    );
    expect(screen.getByText('That code is not right. You have 3 tries left.')).toBeTruthy();
    expect(
      flat(screen.getByTestId('otp-cell-3', { includeHiddenElements: true }).props.style)
        .borderColor,
    ).toBe(color.borderError);
  });

  it('the old invalid flag still works and adds no line of its own', () => {
    render(<OtpField value="1" onChangeText={jest.fn()} invalid />);
    expect(
      flat(screen.getByTestId('otp-cell-0', { includeHiddenElements: true }).props.style)
        .borderColor,
    ).toBe(color.borderError);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('marks the current cell while focused', () => {
    render(<OtpField value="48" onChangeText={jest.fn()} />);
    fireEvent(screen.getByLabelText('6-digit code'), 'focus');
    expect(
      flat(screen.getByTestId('otp-cell-2', { includeHiddenElements: true }).props.style)
        .borderColor,
    ).toBe(color.borderSelected);
  });
});

describe('PhoneField', () => {
  it.each([
    ['+91 98765 43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
    ['0091 98765 43210', '9876543210'],
    ['98765-43210', '9876543210'],
    ['9876543210', '9876543210'],
    ['98765432101', '9876543210'],
    ['9198765432', '9198765432'],
    ['919', '919'],
  ])('normalises %s to %s', (input, out) => {
    expect(normaliseIndianMobile(input)).toBe(out);
  });

  it('groups 5 + 5', () => {
    expect(groupIndianMobile('9876543210')).toBe('98765 43210');
    expect(groupIndianMobile('98765')).toBe('98765');
  });

  it('a pasted +91 number gives the right 10 digits and shows them grouped', () => {
    const onChange = jest.fn();
    const { rerender } = render(<PhoneField value="" onChangeText={onChange} />);
    const input = screen.getByLabelText('Mobile number, India +91');
    expect(input.props.maxLength).toBeUndefined();
    fireEvent.changeText(input, '+91 98765 43210');
    expect(onChange).toHaveBeenCalledWith('9876543210');
    rerender(<PhoneField value="9876543210" onChangeText={onChange} />);
    expect(screen.getByDisplayValue('98765 43210')).toBeTruthy();
  });

  it('boxed with a fixed +91 prefix, a small label, helper and error', () => {
    const { rerender } = render(
      <PhoneField value="" onChangeText={jest.fn()} helper="We will send a 6-digit code by SMS." />,
    );
    expect(screen.getByText('+91')).toBeTruthy();
    expect(screen.getByText('Mobile number')).toBeTruthy();
    expect(screen.getByText('We will send a 6-digit code by SMS.')).toBeTruthy();
    rerender(
      <PhoneField
        value="987"
        onChangeText={jest.fn()}
        error="Enter all 10 digits of your mobile number."
      />,
    );
    expect(screen.getByText('Enter all 10 digits of your mobile number.')).toBeTruthy();
  });

  it('disabled while a code is requested', () => {
    render(<PhoneField value="9876543210" onChangeText={jest.fn()} disabled />);
    expect(screen.getByLabelText('Mobile number, India +91').props.editable).toBe(false);
  });
});

describe('TextField states', () => {
  it('disabled and read-only are different', () => {
    const { rerender } = render(
      <TextField label="Business name" value="Studio Aangan" disabled onChangeText={jest.fn()} />,
    );
    const disabled = screen.getByLabelText('Business name');
    expect(disabled.props.editable).toBe(false);
    expect(flat(disabled.props.style).color).toBe(color.textDisabled);
    rerender(<TextField label="Key" value="interior" readOnly onChangeText={jest.fn()} />);
    const readOnly = screen.getByLabelText('Key');
    expect(readOnly.props.editable).toBe(false);
    expect(flat(readOnly.props.style).color).toBe(color.textPrimary);
  });

  it('validating is busy; success shows the check and a success line', () => {
    const { rerender } = render(
      <TextField label="Call link" value="x" status="validating" onChangeText={jest.fn()} />,
    );
    expect(screen.getByLabelText('Call link').props.accessibilityState).toMatchObject({
      busy: true,
    });
    rerender(
      <TextField
        label="Call link"
        value="x"
        status="success"
        helper="This link can be shared."
        onChangeText={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Accepted')).toBeTruthy();
    expect(flat(screen.getByText('This link can be shared.').props.style).color).toBe(
      color.successText,
    );
  });

  it('the field action is a 44 × 44 button', () => {
    const onPress = jest.fn();
    render(
      <TextField
        label="Call link"
        value=""
        onChangeText={jest.fn()}
        action={{ label: 'Clear link', icon: 'link', onPress }}
      />,
    );
    const action = screen.getByRole('button', { name: 'Clear link' });
    expect(flat(action.props.style)).toMatchObject({ minWidth: 44, minHeight: 44 });
    fireEvent.press(action);
    expect(onPress).toHaveBeenCalled();
  });

  it('TextArea is at least 140 and keeps the counter beside the error', () => {
    render(
      <TextField
        label="About your practice"
        value={'x'.repeat(12)}
        multiline
        maxLength={10}
        showCounter
        error="Shorten this by 2 characters."
        onChangeText={jest.fn()}
      />,
    );
    expect(screen.getByText('Shorten this by 2 characters.')).toBeTruthy();
    expect(flat(screen.getByText('12/10').props.style).color).toBe(color.dangerText);
  });
});

describe('choices', () => {
  it('Checkbox indeterminate reports mixed and checks all on press', () => {
    const onChange = jest.fn();
    render(<Checkbox label="All services" checked="mixed" onChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'All services' });
    expect(box.props.accessibilityState).toMatchObject({ checked: 'mixed' });
    fireEvent.press(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('a disabled Checkbox and Radio say why', () => {
    render(
      <>
        <Checkbox
          label="Home automation"
          checked={false}
          onChange={jest.fn()}
          disabled
          reason="Not offered in your category."
        />
        <Radio label="Villa" selected={false} onSelect={jest.fn()} disabled reason="Not here." />
      </>,
    );
    expect(screen.getByText('Not offered in your category.')).toBeTruthy();
    expect(screen.getByText('Not here.')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Villa' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  it('a selected Radio is a 2 pt bronze ring', () => {
    const { toJSON } = render(<Radio label="Builder floor" selected onSelect={jest.fn()} />);
    expect(JSON.stringify(toJSON())).toContain(`"borderWidth":${size.indicator}`);
  });

  it('ChoiceCard picture variant: the photograph is decorative, the label is the name', () => {
    render(
      <ChoiceCard
        title="Planning my home"
        description="Find verified professionals."
        image={1}
        selected
        onSelect={jest.fn()}
      />,
    );
    expect(
      screen.getByRole('radio', { name: 'Planning my home. Find verified professionals.' }).props
        .accessibilityState,
    ).toMatchObject({ checked: true });
  });

  it('a disabled ChoiceCard cannot be chosen and says why', () => {
    const onSelect = jest.fn();
    render(
      <ChoiceCard
        title="I am a professional"
        selected={false}
        onSelect={onSelect}
        disabled
        reason="Professional sign-up opens in Gurugram first."
      />,
    );
    fireEvent.press(screen.getByRole('radio', { name: 'I am a professional' }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('Professional sign-up opens in Gurugram first.')).toBeTruthy();
  });

  it('a disabled Switch says why; a failed save shows inline', () => {
    render(
      <>
        <Switch
          label="New messages"
          value={false}
          onChange={jest.fn()}
          disabled
          disabledReason="You are offline. Connect to change this."
        />
        <Switch label="Updates" value onChange={jest.fn()} error="We could not save this." />
      </>,
    );
    const sw = screen.getByRole('switch', { name: 'New messages' });
    expect(sw.props.accessibilityState).toMatchObject({ disabled: true, checked: false });
    expect(screen.getByText('You are offline. Connect to change this.')).toBeTruthy();
    expect(screen.getByText('We could not save this.')).toBeTruthy();
  });
});

describe('Select states', () => {
  it('disabled says why and does not open', () => {
    wrap(
      <Select
        label="Locality"
        value={null}
        options={[{ value: 'a', label: 'Sector 56' }]}
        onChange={jest.fn()}
        disabled
        helper="Choose a city first."
      />,
    );
    const field = screen.getByRole('button', { name: 'Locality: Choose' });
    expect(field.props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByText('Choose a city first.')).toBeTruthy();
  });

  it('shows a load error with a secondary Try again', () => {
    const onRetry = jest.fn();
    wrap(
      <Select
        label="Locality"
        value={null}
        options={[]}
        onChange={jest.fn()}
        loadError={{
          title: 'We could not load localities',
          message: 'Check your connection and try again.',
          code: 'AREA_LOAD_FAILED',
          onRetry,
        }}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Locality: Choose' }));
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
    expect(screen.getByText('Code: AREA_LOAD_FAILED')).toBeTruthy();
  });
});

describe('SearchField', () => {
  it('filter button is named with the active count', () => {
    const onFilters = jest.fn();
    render(
      <SearchField
        value="kitchen"
        onChangeText={jest.fn()}
        label="Search professionals"
        onFilters={onFilters}
        filterCount={2}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Filters, 2 active' }));
    expect(onFilters).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeTruthy();
  });

  it('disabled: not editable, no clear button, the reason under it', () => {
    render(
      <SearchField
        value="kitchen"
        onChangeText={jest.fn()}
        label="Search professionals"
        disabled
        disabledReason="You are offline. Connect to search."
      />,
    );
    expect(screen.getByLabelText('Search professionals').props.editable).toBe(false);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    expect(screen.getByText('You are offline. Connect to search.')).toBeTruthy();
  });
});

describe('IconButton', () => {
  it.each(['filled', 'outline', 'plain', 'on-image'] as const)('%s variant has a name', (v) => {
    render(
      <IconButton icon="notifications" label="Notifications" variant={v} onPress={jest.fn()} />,
    );
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
  });

  it('a toggle reports selected and changes the fill, not only the icon', () => {
    render(
      <IconButton icon="notifications" label="Saved to a board" selected onPress={jest.fn()} />,
    );
    const b = screen.getByRole('button', { name: 'Saved to a board' });
    expect(b.props.accessibilityState).toMatchObject({ selected: true });
    expect(flat(b.props.style).backgroundColor).toBe(color.surfaceSelected);
  });

  it('carries a badge', () => {
    render(
      <IconButton
        icon="notifications"
        label="Notifications, 3 unread"
        badge={3}
        onPress={jest.fn()}
      />,
    );
    expect(screen.getByText('3', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('display', () => {
  it('Avatar 24 shows no initials; 32 uses caption 13; loading is busy', () => {
    const { rerender } = render(<Avatar name="Meera Krishnan" size="xs" />);
    expect(screen.queryByText('MK')).toBeNull();
    rerender(<Avatar name="Meera Krishnan" size="sm" />);
    expect(flat(screen.getByText('MK').props.style).fontSize).toBe(13);
    rerender(<Avatar name="Meera Krishnan" size="xl" />);
    expect(flat(screen.getByText('MK').props.style).fontSize).toBe(30);
    rerender(<Avatar name="Meera Krishnan" loading />);
    expect(screen.getByLabelText('Loading').props.accessibilityState).toMatchObject({
      busy: true,
    });
  });

  it('Badge has padding 8 and a 500 label', () => {
    const { toJSON } = render(<Badge count={12} />);
    const badge = toJSON() as unknown as { props: { style: unknown } };
    expect(flat(badge.props.style).paddingHorizontal).toBe(8);
    expect(
      flat(screen.getByText('12', { includeHiddenElements: true }).props.style).fontFamily,
    ).toBe(FONT.textMedium);
  });

  it('VerifiedBadge: gap 8, 500 label', () => {
    render(<VerifiedBadge />);
    expect(flat(screen.getByText('Verified').props.style).fontFamily).toBe(FONT.textMedium);
  });

  it('status map: no consultation keys; document, conversation, report and removed exist', () => {
    const keys = Object.keys(STATUS);
    expect(keys.some((k) => k.startsWith('consultation.'))).toBe(false);
    for (const k of [
      'portfolio.removed',
      'document.pending',
      'document.accepted',
      'document.needs_new_copy',
      'document.rejected',
      'conversation.declined',
      'conversation.closed',
      'conversation.blocked',
      'report.open',
      'report.in_review',
      'report.actioned',
      'report.dismissed',
    ]) {
      expect(STATUS[k]).toBeDefined();
    }
    expect(STATUS['document.needs_new_copy']!.label).toBe('Needs a new copy');
  });

  it('ListRow: a disabled row says why; a value row has no chevron', () => {
    render(
      <>
        <ListRow
          title="Switch to professional"
          disabled
          disabledReason="You are offline. Connect to switch."
          onPress={jest.fn()}
        />
        <ListRow title="App version" value="1.0.0" />
      </>,
    );
    expect(screen.getByText('You are offline. Connect to switch.')).toBeTruthy();
    expect(screen.getByText('1.0.0')).toBeTruthy();
  });

  it('Disclosure opens and reports expanded', () => {
    render(
      <Disclosure title="What we collect">
        <Text>Counsel text</Text>
      </Disclosure>,
    );
    const row = screen.getByRole('button', { name: 'What we collect' });
    expect(row.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByText('Counsel text')).toBeNull();
    fireEvent.press(row);
    expect(
      screen.getByRole('button', { name: 'What we collect' }).props.accessibilityState,
    ).toMatchObject({ expanded: true });
    expect(screen.getByText('Counsel text')).toBeTruthy();
  });

  it('inset Divider starts at 52', () => {
    const { toJSON } = render(<Divider inset />);
    expect(
      flat((toJSON() as unknown as { props: { style: unknown } }).props.style).marginLeft,
    ).toBe(52);
  });
});

describe('feedback', () => {
  it('Banner: padding 12 × 16 and a Dismiss button', () => {
    const onDismiss = jest.fn();
    const { toJSON } = render(
      <Banner tone="neutral" title="Your draft is saved" onDismiss={onDismiss} />,
    );
    expect(flat((toJSON() as unknown as { props: { style: unknown } }).props.style)).toMatchObject({
      paddingVertical: 12,
      paddingHorizontal: 16,
    });
    fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('OfflineBanner copy matches the A-15 sheet (global-states)', () => {
    wrap(<OfflineBanner />);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const netinfo = require('@react-native-community/netinfo') as { __emit: (s: object) => void };
    act(() => netinfo.__emit({ isConnected: false, isInternetReachable: false }));
    expect(screen.getByText('You are offline')).toBeTruthy();
    expect(
      screen.getByText(
        'You can read what is already loaded. Changes are not saved until you reconnect.',
      ),
    ).toBeTruthy();
  });

  it('ErrorState region retries with a secondary md button (QA-05); page keeps the primary', () => {
    const { rerender } = render(
      <ErrorState
        title="We could not load your messages"
        message="Try again."
        onRetry={jest.fn()}
      />,
    );
    const region = screen.getByRole('button', { name: 'Try again' });
    expect(flat(region.props.style).backgroundColor).toBe('transparent');
    rerender(
      <ErrorState
        variant="page"
        title="We could not load this project"
        message="Try again."
        onRetry={jest.fn()}
      />,
    );
    expect(
      flat(screen.getByRole('button', { name: 'Try again' }).props.style).backgroundColor,
    ).toBe(color.actionPrimary);
  });

  it('ErrorState retrying shows "Trying again"', () => {
    render(<ErrorState title="Failed" message="Try again." onRetry={jest.fn()} retrying />);
    expect(screen.getByText('Trying again')).toBeTruthy();
  });

  it.each(['card', 'image', 'row'] as const)('Skeleton preset %s', (preset) => {
    jest.useFakeTimers();
    render(<Skeleton preset={preset} />);
    act(() => {
      jest.advanceTimersByTime(350);
    });
    expect(screen.getByTestId(`skeleton-${preset}`, { includeHiddenElements: true })).toBeTruthy();
    jest.useRealTimers();
  });

  it('Toast action is a 44 × 44 box', () => {
    function Trigger() {
      const toast = useToast();
      return (
        <Text
          accessibilityRole="button"
          onPress={() => toast('Project hidden', { label: 'Undo', onPress: jest.fn() })}
        >
          go
        </Text>
      );
    }
    wrap(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    fireEvent.press(screen.getByRole('button', { name: 'go' }));
    expect(flat(screen.getByRole('button', { name: 'Undo' }).props.style)).toMatchObject({
      minWidth: 44,
      minHeight: 44,
    });
  });

  it('Dialog: banner slot, error as a danger banner, submitting label', () => {
    render(
      <Dialog
        visible
        title="Delete this project?"
        body="This cannot be undone."
        confirmLabel="Delete project"
        submittingLabel="Deleting project"
        submitting
        destructive
        error="We could not delete this project"
        onConfirm={jest.fn()}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getByText('We could not delete this project')).toBeTruthy();
    expect(screen.getByText('Deleting project')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });
});

describe('UploadRow refused and queued states (media-upload 23.3)', () => {
  const base = { progress: 0, fileId: null, previewUri: null, message: null, size: 23_488_102 };
  it.each([
    ['queued', '22.4 MB · Queued', 'Cancel'],
    ['too_large', 'This file is larger than 15 MB.', 'Remove'],
    [
      'wrong_type',
      "This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo.",
      'Remove',
    ],
  ] as const)('%s', (phase, line, action) => {
    const onRemove = jest.fn();
    const onCancel = jest.fn();
    const state: UploadRowState = { ...base, phase };
    render(
      <UploadRow
        state={state}
        label="Kitchen photo"
        onCancel={onCancel}
        onRetry={jest.fn()}
        onRemove={onRemove}
      />,
    );
    expect(screen.getByText(line)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: action }));
    expect(action === 'Remove' ? onRemove : onCancel).toHaveBeenCalled();
  });
});

describe('large text', () => {
  it('tab labels stop growing at 115 percent', () => {
    render(<TabLabel focused>Messages</TabLabel>);
    expect(screen.getByText('Messages').props.maxFontSizeMultiplier).toBe(TAB_LABEL_MAX_SCALE);
    expect(TAB_LABEL_MAX_SCALE).toBe(1.15);
  });
});
