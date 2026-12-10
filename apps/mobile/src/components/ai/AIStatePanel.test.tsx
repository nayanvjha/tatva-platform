import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { AIStatePanel } from './AIStatePanel';
import { AI_STATE_NAMES, aiStateCopy, type AiStateName, type AiStateVars } from './copy';

/**
 * AC-9: every AI-11 state renders the exact title, body and actions from prompt 68.2 (copied here
 * by hand from the table, so a change to the copy file cannot pass by changing both).
 */
const VARS: AiStateVars = { percent: 62, ready: 2, total: 3, n: 2, resetDate: 'Sun 1 Nov 2026' };

const EXPECTED: Record<
  AiStateName,
  { title: string | null; body: string | null; actions: string[]; tone: string }
> = {
  consent_needed: {
    title: 'Before we use Tatva AI',
    body: null,
    actions: ['Agree and continue', 'Not now'],
    tone: 'neutral',
  },
  consent_declined: {
    title: 'Tatva AI is off for this',
    body: 'You can do this yourself, or turn on Tatva AI processing later in Account.',
    actions: ['Continue without Tatva AI', 'Turn on'],
    tone: 'info',
  },
  uploading: { title: 'Uploading your photo', body: '62%', actions: ['Cancel'], tone: 'neutral' },
  checking_photo: {
    title: 'Checking the photo',
    body: 'Making sure the room is clear enough to work with.',
    actions: ['Cancel'],
    tone: 'neutral',
  },
  unclear_photo: {
    title: 'This photo is hard to read',
    body: 'Try again in daylight, from a corner, with the whole room in view.',
    actions: ['Retake', 'Choose another'],
    tone: 'warning',
  },
  photo_refused: {
    title: "We can't use this photo",
    body: 'Photos with people or documents are not sent to Tatva AI. Choose a photo of the room only.',
    actions: ['Choose another'],
    tone: 'neutral',
  },
  generating: {
    title: 'Making three directions',
    body: 'You can leave this screen.',
    actions: ['Cancel'],
    tone: 'neutral',
  },
  taking_longer: {
    title: 'This is taking longer than usual',
    body: "We'll keep going and notify you when it's ready.",
    actions: ['Notify me', 'Cancel'],
    tone: 'neutral',
  },
  background_complete: {
    title: 'Your redesign is ready',
    body: 'Open Tatva to see it.',
    actions: ['Open'],
    tone: 'neutral',
  },
  partial_results: {
    title: '2 of 3 directions are ready',
    body: "One didn't work. Try it again or carry on with these.",
    actions: ['Try again', 'Dismiss'],
    tone: 'warning',
  },
  cancelled: {
    title: 'Stopped',
    body: "Nothing was made. This didn't use one of your 2.",
    actions: ['Start again'],
    tone: 'neutral',
  },
  failed: {
    title: "That didn't work",
    body: "We couldn't make this. Your photo and choices are kept.",
    actions: ['Try again', 'Continue without Tatva AI'],
    tone: 'danger',
  },
  timed_out: {
    title: 'No response from Tatva AI',
    body: 'Your choices are kept. Try again in a few minutes.',
    actions: ['Try again'],
    tone: 'danger',
  },
  // ARD 03A: J-42 stopped a run that stopped moving.
  stale_run: {
    title: "That didn't work",
    body: 'This took too long, so we stopped it. You can try again.',
    actions: ['Try again'],
    tone: 'danger',
  },
  content_policy: {
    title: null,
    body: "We can't work with this. Try a different photo or description.",
    actions: ['Choose another', 'Continue without Tatva AI'],
    tone: 'neutral',
  },
  validation_removed: {
    title: 'We removed part of the result',
    body: "It included figures we don't allow Tatva AI to give, such as prices or measurements.",
    actions: ['Dismiss'],
    tone: 'warning',
  },
  limit_low: {
    title: '2 left this month',
    body: 'Resets Sun 1 Nov 2026.',
    actions: [],
    tone: 'warning',
  },
  limit_reached: {
    title: "You've used this month's Tatva AI designs",
    body: 'You can make more after Sun 1 Nov 2026. You can still save ideas, build boards and message professionals.',
    actions: ['Browse ideas'],
    tone: 'neutral',
  },
  offline: {
    title: "You're offline",
    body: 'Connect to use Tatva AI. Your photo and choices are kept here.',
    actions: [],
    tone: 'neutral',
  },
  not_set_up: {
    title: 'Not set up yet',
    body: "Tatva AI designs aren't switched on for this test version yet. Your photo and choices are saved, and you can continue as soon as it's ready.",
    actions: ['Continue without Tatva AI'],
    tone: 'neutral',
  },
  service_paused: {
    title: 'Tatva AI is paused for now',
    // MVP-T46: true for the kill switch and the monthly spend cap alike.
    body: 'Your work is safe. Try again later.',
    actions: ['Continue without Tatva AI'],
    tone: 'info',
  },
  input_too_long: {
    title: null,
    body: 'Shorten this to 2 characters to continue.',
    actions: [],
    tone: 'danger',
  },
  empty_output: {
    title: 'Nothing came back',
    body: 'Try again with a little more detail.',
    actions: ['Try again'],
    tone: 'neutral',
  },
  account_restricted: {
    title: "Tatva AI isn't available on a suspended account",
    body: 'You can still read your messages.',
    actions: ['See details'],
    tone: 'neutral',
  },
  provider_down: {
    title: "Tatva AI can't be reached right now",
    body: 'Your choices are kept. Try again in a few minutes.',
    actions: ['Try again'],
    tone: 'danger',
  },
  consent_withdrawn: {
    title: 'Tatva AI processing is off',
    body: 'Your past Tatva AI designs stay until you delete them.',
    actions: ['Turn on again'],
    tone: 'info',
  },
};

describe('AI-11 AIStatePanel (prompt 68.2)', () => {
  it('names all 23 states in the table order plus stale_run (ARD 03A), not_set_up (EC-003) and provider_down (MVP-T46)', () => {
    expect(AI_STATE_NAMES).toHaveLength(26);
    expect(new Set(AI_STATE_NAMES).size).toBe(26);
    expect(AI_STATE_NAMES.slice(-2)).toEqual(['not_set_up', 'provider_down']);
    expect(Object.keys(EXPECTED).sort()).toEqual([...AI_STATE_NAMES].sort());
  });

  it.each(AI_STATE_NAMES.map((s) => [s]))('%s renders its exact copy and actions', (state) => {
    const onAction = jest.fn();
    render(<AIStatePanel state={state} vars={VARS} onAction={onAction} />);
    const panel = within(screen.getByTestId(`ai-state-${state}`));
    const want = EXPECTED[state];
    if (want.title) expect(panel.getByRole('header', { name: want.title })).toBeTruthy();
    else expect(panel.queryByRole('header')).toBeNull();
    if (want.body) expect(panel.getByText(want.body)).toBeTruthy();
    const buttons = panel.queryAllByRole('button');
    expect(buttons.map((b) => b.props.accessibilityLabel as string)).toEqual(want.actions);
    // Never more than two actions in a state panel.
    expect(buttons.length).toBeLessThanOrEqual(2);
    // Every button is at least the 44 pt target.
    for (const b of buttons) {
      const flat = [b.props.style].flat(3) as { minHeight?: number; height?: number }[];
      const h = Math.max(...flat.map((s) => s?.minHeight ?? s?.height ?? 0));
      expect(h).toBeGreaterThanOrEqual(44);
    }
    expect(aiStateCopy(state, VARS).tone).toBe(want.tone);
    // A status region announced politely.
    expect(screen.getByTestId(`ai-state-${state}`).props.accessibilityLiveRegion).toBe('polite');
  });

  it('reports the pressed action by name', () => {
    const onAction = jest.fn();
    render(<AIStatePanel state="failed" onAction={onAction} />);
    fireEvent.press(screen.getByRole('button', { name: 'Continue without Tatva AI' }));
    expect(onAction).toHaveBeenCalledWith('continue_without_ai');
  });

  it('limit reached and the professional variant: the manual path, never a purchase', () => {
    render(<AIStatePanel state="limit_reached" role="professional" vars={VARS} />);
    expect(
      screen.getByText('You can make more after Sun 1 Nov 2026. You can still write it yourself.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Write it myself' })).toBeTruthy();
    expect(screen.queryByText(/buy|upgrade|plan/i)).toBeNull();
  });

  it('cancelled never shows an invented number while the limits rule is open', () => {
    render(<AIStatePanel state="cancelled" />);
    expect(screen.getByText('Nothing was made.')).toBeTruthy();
  });

  it('a refusal uses the 68.10 case copy and stays neutral', () => {
    render(<AIStatePanel state="content_policy" vars={{ policy: 'figures' }} />);
    expect(
      screen.getByText(
        "Tatva AI doesn't give prices, measurements or recommend professionals. You can ask professionals directly.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Find professionals' })).toBeTruthy();
  });
});
