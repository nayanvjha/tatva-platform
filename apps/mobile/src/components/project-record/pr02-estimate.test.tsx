import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { Estimate, Project } from '@tatva/contracts';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';
import { takeComposerText } from '@/components/messaging/Composer';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { CONV, LATER, PID, V1_LINES, estimate, project, summaryOf } from './fixtures';
import { EstimateScreen } from './EstimateScreen';
import { flush, isDisabled, wrap } from './testing';

/** PR1.3 PR-02 Estimate (homeowner): every frame on the sheet, and the 360 fit. */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

let p: Project;
let e: Estimate;
let accept: () => Promise<unknown>;

let planReport: unknown = null;
beforeEach(() => {
  jest.clearAllMocks();
  e = estimate();
  p = project();
  accept = () =>
    Promise.resolve({
      ...p,
      status: 'active',
      needs_me: [],
      accepted_estimate_version: 1,
      accepted_at: LATER,
    });
  planReport = null;
  mockRequest.mockImplementation((path, opts) => {
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === `/projects/${PID}/estimates/1`) return Promise.resolve(e);
    if (path === `/projects/${PID}/estimates/1/staleness`) return Promise.resolve(planReport);
    if (path === `/projects/${PID}/estimates/1/accept`) return accept();
    if (path === `/projects/${PID}/estimates/1/decline`)
      return Promise.resolve({ ...p, needs_me: [] });
    return Promise.reject(new Error(`unexpected ${path} ${opts?.method ?? ''}`));
  });
});

const show = async (width = 390) => {
  wrap(<EstimateScreen id={PID} version={1} />, width);
  await flush();
};

describe('PR-02 estimate', () => {
  it('W3.07: a plan change since the fill shows the change list and holds Accept', async () => {
    planReport = {
      stale: true,
      reason: 'plan_changed',
      plan_id: PID,
      from_plan_version: 1,
      to_plan_version: 2,
      changed: [
        {
          line_key: null,
          boq_line_id: 'r1:flooring',
          label: 'Floor finish area',
          room: 'Living',
          old_quantity: 11.36,
          new_quantity: 9.9,
          unit: 'sq_m',
        },
      ],
      removed: [],
      added: [],
      spec_changed: [],
    };
    await show();
    expect(screen.getByTestId('plan-stale')).toBeTruthy();
    expect(screen.getByText('Plan changed since this estimate')).toBeTruthy();
    expect(screen.getByText('Floor finish area: 11.36 sq_m before, 9.9 sq_m now')).toBeTruthy();
  });

  it('Sent: lines by room with quantity, rate, amount and spec; totals; terms; the two actions', async () => {
    await show();
    expect(screen.getByText('Version 1, sent 6 Nov')).toBeTruthy();
    expect(screen.getByText('Kitchen')).toBeTruthy();
    expect(screen.getByText('Living room')).toBeTruthy();
    expect(screen.getByText('Whole job')).toBeTruthy();
    expect(screen.getByText('Base cabinet, BWP ply with laminate')).toBeTruthy();
    expect(screen.getByText('12 running ft at ₹2,400')).toBeTruthy();
    expect(screen.getByText('₹28,800')).toBeTruthy();
    expect(screen.getByText('600 x 560 x 850 mm. Laminate, matte walnut')).toBeTruthy();
    const totals = screen.getByTestId('totals');
    expect(within(totals).getByText('Subtotal')).toBeTruthy();
    expect(within(totals).getByText('₹1,07,100')).toBeTruthy();
    expect(within(totals).getByText('GST at 18%, added by Ankit')).toBeTruthy();
    expect(within(totals).getByText('₹19,278')).toBeTruthy();
    expect(within(totals).getByText('Estimate total')).toBeTruthy();
    expect(within(totals).getByText('₹1,26,378')).toBeTruthy();
    expect(screen.getByText('Payment terms, written by Ankit Mehra')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept estimate' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeTruthy();
  });

  it('Accept sheet: the fixed line verbatim, then accept with the version and total seen', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Accept estimate' }));
    const sheet = screen.getByTestId('accept-sheet');
    expect(within(sheet).getByText('You are agreeing to version 1 with Ankit Mehra.')).toBeTruthy();
    expect(
      within(sheet).getByText(
        'Tatva records what you and Ankit Mehra agreed. Tatva does not collect, hold or release money.',
      ),
    ).toBeTruthy();
    // W0.04: the shared approval facts name what, the version, the scope and who approves.
    const facts = within(sheet).getByTestId('approval-facts');
    expect(facts.props.accessibilityLabel).toMatch(
      /^What you approve: Estimate for .+\. Version: 1\. Covers: Price and terms\. Approved by: /,
    );
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/1/accept`,
      expect.objectContaining({ method: 'POST', body: { version: 1, total_paise: e.total_paise } }),
    );
  });

  it('Accepted: the success banner, no actions', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Accept estimate' }));
    e = estimate({ status: 'accepted', decided_at: LATER });
    p = project({
      status: 'active',
      needs_me: [],
      accepted_estimate_version: 1,
      accepted_at: LATER,
    });
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(screen.getAllByText('Estimate accepted').length).toBe(2); // banner and toast
    expect(
      screen.getByText('This is now the agreed amount. A card was posted in your chat with Ankit.'),
    ).toBeTruthy();
    expect(screen.queryByTestId('accept-bar')).toBeNull();
  });

  it('Accepted, opened later: the meta says who accepted when', async () => {
    e = estimate({ status: 'accepted', decided_at: LATER });
    p = project({
      status: 'active',
      needs_me: [],
      accepted_estimate_version: 1,
      accepted_at: LATER,
    });
    await show();
    expect(screen.getByText('Version 1. Accepted by you on 7 Nov')).toBeTruthy();
    expect(screen.queryByTestId('accept-bar')).toBeNull();
  });

  it('Accepted, opened later: the certificate stamp shows who approved it and when', async () => {
    e = estimate({ status: 'accepted', decided_at: LATER });
    p = project({
      status: 'active',
      needs_me: [],
      accepted_estimate_version: 1,
      accepted_at: LATER,
    });
    await show();
    const stamp = screen.getByTestId('estimate-stamp');
    expect(within(stamp).getByText('Approved')).toBeTruthy();
    expect(within(stamp).getByText('Approved by you')).toBeTruthy();
    expect(within(stamp).getByText('7 Nov')).toBeTruthy();
  });

  it('Accepted, the professional reads it: the stamp names the homeowner who approved', async () => {
    e = estimate({ status: 'accepted', decided_at: LATER });
    p = project({
      my_side: 'professional',
      status: 'active',
      needs_me: [],
      accepted_estimate_version: 1,
      accepted_at: LATER,
    });
    await show();
    const stamp = screen.getByTestId('estimate-stamp');
    expect(within(stamp).getByText('Approved by Priya Sharma, homeowner')).toBeTruthy();
  });

  it('Sent, not yet accepted: no certificate stamp', async () => {
    await show();
    expect(screen.queryByTestId('estimate-stamp')).toBeNull();
  });

  it('Stale: ESTIMATE_STALE shows "A newer estimate arrived", nothing accepted, the bar disabled', async () => {
    accept = () => Promise.reject(new ApiError('ESTIMATE_STALE', 409, 'r'));
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Accept estimate' }));
    p = project({ current_estimate: summaryOf(estimate({ version: 2 })) });
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(screen.getByText('A newer estimate arrived')).toBeTruthy();
    expect(
      screen.getByText('Ankit sent version 2 while you were reading. Nothing was accepted.'),
    ).toBeTruthy();
    const bar = screen.getByTestId('accept-bar');
    expect(isDisabled(within(bar).getByRole('button', { name: 'Accept estimate' }))).toBe(true);
    fireEvent.press(screen.getByRole('button', { name: 'See the changes' }));
    expect(router.replace).toHaveBeenCalledWith(`/record/${PID}/estimate/2`);
  });

  it('Decline confirm: from the overflow, a record entry', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'More options' }));
    fireEvent.press(screen.getByText('Decline this version'));
    expect(screen.getByText('Decline version 1?')).toBeTruthy();
    expect(
      screen.getByText('Ankit will be told you asked for changes. A new version can follow.'),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Decline' }));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/1/decline`,
      expect.objectContaining({ body: { version: 1, total_paise: e.total_paise } }),
    );
  });

  it('Declined: the banner and no actions', async () => {
    e = estimate({ status: 'declined', decided_at: LATER });
    p = project({ needs_me: [] });
    await show();
    expect(screen.getByText('You asked for changes')).toBeTruthy();
    expect(screen.queryByTestId('accept-bar')).toBeNull();
  });

  it('Ask for changes: opens the chat composer with "About the estimate: ", declines nothing', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Ask for changes' }));
    expect(router.push).toHaveBeenCalledWith(`/messages/${CONV}`);
    expect(takeComposerText(CONV)).toBe('About the estimate: ');
    expect(mockRequest).not.toHaveBeenCalledWith(
      `/projects/${PID}/estimates/1/decline`,
      expect.anything(),
    );
  });

  it('Offline: what is loaded stays readable, Accept is disabled', async () => {
    await show();
    const netinfo = jest.requireMock<{ __emit: (s: object) => void }>(
      '@react-native-community/netinfo',
    );
    act(() => netinfo.__emit({ isConnected: false, isInternetReachable: false }));
    await flush();
    expect(screen.getByText('Base cabinet, BWP ply with laminate')).toBeTruthy();
    expect(isDisabled(screen.getByRole('button', { name: 'Accept estimate' }))).toBe(true);
    act(() => netinfo.__emit({ isConnected: true, isInternetReachable: true }));
  });

  it('360 fit: amounts never wrap, labels may; the bar holds two full-width buttons', async () => {
    e = estimate({ lines: V1_LINES.slice(0, 3) });
    await show(360);
    for (const amount of screen.getAllByTestId('line-amount')) {
      expect(amount.props.numberOfLines).toBe(1);
      expect(StyleSheet.flatten(amount.props.style as object)).not.toHaveProperty('width');
    }
    const label = screen.getByText('Base cabinet, BWP ply with laminate');
    expect(label.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(label.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
    expect(within(screen.getByTestId('accept-bar')).getAllByRole('button')).toHaveLength(2);
  });

  it('the professional reads the same page with no actions', async () => {
    p = project({ my_side: 'professional', needs_me: [] });
    await show();
    expect(screen.getByText('For Priya Sharma')).toBeTruthy();
    expect(screen.getByText('GST at 18%, added by you')).toBeTruthy();
    expect(screen.queryByTestId('accept-bar')).toBeNull();
  });
});
