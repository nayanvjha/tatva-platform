import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AIConsentSheet } from './AIConsentSheet';
import { AITag } from './AITag';
import { AI_ALT_PREFIX, aiAlt } from './copy';
import { GenerationProgress } from './GenerationProgress';
import { UsageMeter } from './UsageMeter';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);

type Styled = { props: { style?: unknown } };
const heightOf = (el: Styled) => {
  const flat = [el.props.style].flat(3) as { minHeight?: number; height?: number }[];
  return Math.max(...flat.map((s) => s?.minHeight ?? s?.height ?? 0));
};
const widthOf = (el: Styled) => {
  const flat = [el.props.style].flat(3) as { width?: unknown; alignSelf?: unknown }[];
  return flat.find((s) => s?.width !== undefined)?.width;
};

describe('AIConsentSheet (prompt 68.4)', () => {
  function sheet(over: Partial<React.ComponentProps<typeof AIConsentSheet>> = {}) {
    const props = {
      visible: true,
      onAgree: jest.fn(),
      onNotNow: jest.fn(),
      onClose: jest.fn(),
      onWithdraw: jest.fn(() => Promise.resolve(true)),
      ...over,
    };
    wrap(<AIConsentSheet {...props} />);
    return props;
  }

  it('four blocks in order, each with its title, no counsel placeholder shown (EC-003)', () => {
    sheet();
    expect(screen.getByRole('header', { name: 'Before we use Tatva AI' })).toBeTruthy();
    const ids = screen
      .getAllByTestId(/^ai-consent-block-/)
      .map((b) => (b.props as { testID: string }).testID);
    expect(ids).toEqual([
      'ai-consent-block-sent',
      'ai-consent-block-who',
      'ai-consent-block-kept',
      'ai-consent-block-choices',
    ]);
    const titles = screen
      .getAllByRole('header')
      .map((h) => (h.props as { children: string }).children)
      .filter((t) => t !== 'Before we use Tatva AI');
    expect(titles).toEqual([
      'What is sent',
      'Who processes it',
      'How long it is kept',
      'Your choices',
    ]);
    expect(screen.getByText('The photo you choose and the choices you make.')).toBeTruthy();
    expect(screen.getByText('Photos with people or documents are not sent.')).toBeTruthy();
    expect(screen.getByText(/^An outside AI service chosen by Tatva/)).toBeTruthy();
    expect(screen.getByText('Your photo and choices may be processed outside India.')).toBeTruthy();
    expect(screen.queryByText(/\[COUNSEL/)).toBeNull();
    expect(
      screen.getByText(
        'You can turn this off any time in Account. You can delete anything Tatva AI made in My Tatva AI designs.',
      ),
    ).toBeTruthy();
    // The unkept-days line waits for a real number.
    expect(screen.queryByText(/removed after/)).toBeNull();
  });

  it('"Agree and continue" and "Not now" are equal: both full width, same height, both enabled', () => {
    const props = sheet();
    const agree = screen.getByRole('button', { name: 'Agree and continue' });
    const notNow = screen.getByRole('button', { name: 'Not now' });
    expect(agree).toBeEnabled();
    expect(notNow).toBeEnabled();
    expect(heightOf(agree)).toBe(heightOf(notNow));
    expect(heightOf(agree)).toBeGreaterThanOrEqual(44);
    expect(widthOf(agree)).toBe(widthOf(notNow));
    // Nothing is pre-ticked: there is no checkbox or switch at all.
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    fireEvent.press(notNow);
    expect(props.onNotNow).toHaveBeenCalledTimes(1);
    fireEvent.press(agree);
    expect(props.onAgree).toHaveBeenCalledTimes(1);
  });

  it('closing on first use is "Not now"', () => {
    const props = sheet();
    fireEvent.press(screen.getAllByRole('button', { name: 'Close' })[0]!);
    expect(props.onNotNow).toHaveBeenCalled();
  });

  it('professional: what is sent names messages, with the clients line marked for counsel', () => {
    sheet({ role: 'professional' });
    expect(
      screen.getByText('Only the messages, boards and notes you choose for each draft.'),
    ).toBeTruthy();
    expect(screen.getByText(/Tatva's notice to homeowners covers this\.$/)).toBeTruthy();
  });

  it('review: the on line, then turn off asks once and withdraws', async () => {
    const props = sheet({ review: true, givenOn: 'Tue 29 Sep 2026' });
    expect(screen.getByText('Tatva AI processing is on since Tue 29 Sep 2026')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Agree and continue' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Turn off Tatva AI processing' }));
    expect(screen.getByText('Turn off Tatva AI processing?')).toBeTruthy();
    expect(
      screen.getByText(
        "You won't be able to use Tatva AI designs or drafts. What was already made stays until you delete it.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Turn off' }));
      await Promise.resolve();
    });
    expect(props.onWithdraw).toHaveBeenCalledTimes(1);
  });

  it('review without consent held offers the first-use actions again', () => {
    sheet({ review: true, givenOn: null });
    expect(screen.queryByText(/Tatva AI processing is on since/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeTruthy();
  });

  it('offline: agree is off with "Connect to continue"', () => {
    sheet({ offline: true });
    expect(screen.getByRole('button', { name: 'Agree and continue' })).toBeDisabled();
    expect(screen.getByText('Connect to continue')).toBeTruthy();
  });
});

describe('UsageMeter (prompt 68.6)', () => {
  it('renders nothing without `remaining`: limits undecided, never an invented number', () => {
    const { toJSON } = render(<UsageMeter status={{ enabled: true }} />);
    expect(toJSON()).toBeNull();
    expect(screen.queryByTestId('usage-meter')).toBeNull();
  });

  it('renders nothing with no status at all', () => {
    render(<UsageMeter status={undefined} />);
    expect(screen.queryByTestId('usage-meter')).toBeNull();
  });

  it('plenty: the caption with the reset date', () => {
    render(
      <UsageMeter
        status={{ enabled: true, remaining: 12, warn_at: 2, reset_at: '2026-11-01T00:00:00.000Z' }}
      />,
    );
    expect(
      screen.getByText('12 Tatva AI designs left this month · Resets Sun 1 Nov 2026'),
    ).toBeTruthy();
  });

  it('professional wording', () => {
    render(<UsageMeter kind="drafts" status={{ enabled: true, remaining: 5 }} />);
    expect(screen.getByText('5 Tatva AI drafts left this month')).toBeTruthy();
  });

  it('low at warn_at: words plus the warning tone, no buy or upgrade control', () => {
    render(
      <UsageMeter
        status={{ enabled: true, remaining: 2, warn_at: 2, reset_at: '2026-11-01T00:00:00.000Z' }}
      />,
    );
    expect(screen.getByText('2 left this month')).toBeTruthy();
    expect(screen.getByText('Resets Sun 1 Nov 2026.')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByText(/buy|upgrade/i)).toBeNull();
  });

  it('none is the Limit reached panel, so the meter draws nothing', () => {
    render(<UsageMeter status={{ enabled: true, remaining: 0, warn_at: 2 }} />);
    expect(screen.queryByTestId('usage-meter')).toBeNull();
  });
});

describe('GenerationProgress (prompt 68.5)', () => {
  it('stages with "{n} of {m}" and no percentage', () => {
    render(
      <GenerationProgress
        progress={{ stage: 'concept', concept: 2, of: 3 }}
        onCancel={jest.fn()}
      />,
    );
    const root = within(screen.getByTestId('generation-progress'));
    expect(root.getByText('Checking the photo')).toBeTruthy();
    expect(root.getAllByText('Making the directions').length).toBeGreaterThan(0);
    expect(root.getByText('Finishing')).toBeTruthy();
    expect(root.getByText('2 of 3')).toBeTruthy();
    expect(root.getByLabelText('Checking the photo, done')).toBeTruthy();
    expect(root.queryByText(/%/)).toBeNull();
    expect(root.queryByRole('progressbar')).toBeNull();
    expect(
      root.getByText("You can leave this screen. We'll notify you when it's ready."),
    ).toBeTruthy();
  });

  it('upload is the one stage with a percentage and a determinate bar', () => {
    render(<GenerationProgress uploadPercent={62} onCancel={jest.fn()} />);
    expect(screen.getByText('62%')).toBeTruthy();
    const bar = screen.getByRole('progressbar');
    expect((bar.props as { accessibilityValue: { text: string } }).accessibilityValue.text).toBe(
      'Uploading, 62 percent',
    );
  });

  it('Cancel comes first and asks nothing', () => {
    const onCancel = jest.fn();
    render(<GenerationProgress progress={{ stage: 'generating' }} onCancel={onCancel} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons[0]!.props.accessibilityLabel).toBe('Cancel');
    fireEvent.press(buttons[0]!);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('AITag (prompt 68.3, 68.12)', () => {
  it('icon plus the words in every variant but the small-tile icon chip, which keeps the name', () => {
    render(
      <>
        <AITag />
        <AITag variant="scrim" />
        <AITag variant="icon" />
      </>,
    );
    expect(screen.getAllByLabelText('Made with Tatva AI')).toHaveLength(3);
    expect(screen.getAllByText('Made with Tatva AI')).toHaveLength(2);
  });

  it('generated image alt text begins "Made with Tatva AI."', () => {
    expect(AI_ALT_PREFIX).toBe('Made with Tatva AI.');
    expect(aiAlt('Concept of a living room. Not to scale.')).toBe(
      'Made with Tatva AI. Concept of a living room. Not to scale.',
    );
  });
});
