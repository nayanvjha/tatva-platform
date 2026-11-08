import { fireEvent, screen, within } from '@testing-library/react-native';
import { diffEstimates, type Estimate, type Project } from '@tatva/contracts';
import { router } from 'expo-router';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { inr, signedInr } from '@/lib/project-record';
import { ChangesScreen } from './ChangesScreen';
import { LATER, NINTH, PID, V1_LINES, estimate, numbered, project, summaryOf } from './fixtures';
import { flush, wrap } from './testing';

/** PR1.3 PR-03 Changes to accept: the changes, the accept sheet, terms only. */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const v1 = estimate({ status: 'accepted', decided_at: LATER });
// Version 2: a tall unit added, wall cabinet 10 to 8 running ft, quartz rate 450 to 520, ceiling removed.
const v2Lines = numbered([
  ...V1_LINES.slice(0, 4).map((l) =>
    l.line_no === 2 ? { ...l, quantity: 8 } : l.line_no === 3 ? { ...l, rate_paise: 52_000 } : l,
  ),
  V1_LINES[5]!,
  {
    line_key: '00000000-0000-4000-8000-000000000099',
    room: 'Kitchen',
    kind: 'item',
    label: 'Tall unit with pull-out larder',
    quantity: 1,
    unit: 'nos',
    rate_paise: 2_200_000,
    spec: { width_mm: 600, depth_mm: 560, height_mm: 2100 },
    source: null,
  },
]);
let to: Estimate;
let from: Estimate;
let p: Project;
let accept: () => Promise<unknown>;

beforeEach(() => {
  jest.clearAllMocks();
  from = v1;
  to = estimate({
    version: 2,
    sent_at: NINTH,
    lines: v2Lines,
    change_reason: 'Client asked for a tall unit. False ceiling moved to a later job.',
  });
  p = project({
    status: 'active',
    needs_me: ['review_change'],
    accepted_estimate_version: 1,
    accepted_at: LATER,
    current_estimate: summaryOf(to),
  });
  accept = () => Promise.resolve({ ...p, needs_me: [], accepted_estimate_version: 2 });
  mockRequest.mockImplementation((path) => {
    if (path === `/projects/${PID}`) return Promise.resolve(p);
    if (path === `/projects/${PID}/estimates/2/diff`)
      return Promise.resolve(diffEstimates(from, to));
    if (path === `/projects/${PID}/estimates/2`) return Promise.resolve(to);
    if (path === `/projects/${PID}/estimates/1`) return Promise.resolve(from);
    if (path === `/projects/${PID}/estimates/2/accept`) return accept();
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async () => {
  wrap(<ChangesScreen id={PID} version={2} />);
  await flush();
};

describe('PR-03 changes to accept', () => {
  it('Changes: the reason, totals with a computed difference, added, changed, removed, unchanged', async () => {
    await show();
    expect(screen.getByText('Change to review')).toBeTruthy();
    expect(screen.getByText('Reason from Ankit')).toBeTruthy();
    expect(
      screen.getByText('Client asked for a tall unit. False ceiling moved to a later job.'),
    ).toBeTruthy();
    expect(screen.getByText('Agreed amount, version 1')).toBeTruthy();
    expect(screen.getByText('New total, version 2')).toBeTruthy();
    const delta = to.total_paise - from.total_paise;
    expect(screen.getByText(signedInr(delta))).toBeTruthy();
    const added = screen.getByTestId('changes-added');
    expect(within(added).getByText('Added, 1 line')).toBeTruthy();
    expect(within(added).getByText('Tall unit with pull-out larder')).toBeTruthy();
    const changed = screen.getByTestId('changes-changed');
    expect(within(changed).getByText('Changed, 2 lines')).toBeTruthy();
    expect(within(changed).getByText('₹19,000')).toBeTruthy(); // old amount, struck
    expect(
      within(changed).getByText('8 running ft at ₹1,900 (Quantity was 10 running ft)'),
    ).toBeTruthy();
    expect(within(changed).getByText('26 sq ft at ₹520 (Rate was ₹450)')).toBeTruthy();
    const removed = screen.getByTestId('changes-removed');
    expect(within(removed).getByText('False ceiling, gypsum with cove')).toBeTruthy();
    expect(screen.getByText('3 lines as before')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Accept changes' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeTruthy();
  });

  it('Accept sheet: the same fixed line; accepting carries version 2 and its total', async () => {
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Accept changes' }));
    const sheet = screen.getByTestId('accept-sheet');
    expect(screen.getByText('Accept version 2?')).toBeTruthy();
    expect(
      within(sheet).getByText(
        `The new agreed amount with Ankit Mehra becomes ${inr(to.total_paise)}. Version 1 is kept in the record.`,
      ),
    ).toBeTruthy();
    expect(
      within(sheet).getByText(
        'Tatva records what you and Ankit Mehra agreed. Tatva does not collect, hold or release money.',
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/projects/${PID}/estimates/2/accept`,
      expect.objectContaining({ body: { version: 2, total_paise: to.total_paise } }),
    );
    expect(router.replace).toHaveBeenCalledWith(`/record/${PID}`);
  });

  it('Stale on accept: the newer estimate banner', async () => {
    accept = () => Promise.reject(new ApiError('ESTIMATE_STALE', 409, 'r'));
    await show();
    fireEvent.press(screen.getByRole('button', { name: 'Accept changes' }));
    fireEvent.press(screen.getByTestId('accept-confirm'));
    await flush();
    expect(screen.getByText('A newer estimate arrived')).toBeTruthy();
    expect(screen.queryByTestId('changes-bar')).toBeNull();
  });

  it('Terms only: no line changed, the total unchanged, the terms old and new, Accept only', async () => {
    to = estimate({
      ...from,
      version: 2,
      status: 'sent',
      decided_at: null,
      sent_at: NINTH,
      change_reason: 'Split the last payment into two.',
      payment_terms:
        '40% when work starts, 40% when cabinets are installed, 10% at handover, 10% after the snag list is done.',
    });
    await show();
    expect(screen.getByText('Split the last payment into two.')).toBeTruthy();
    expect(screen.getByText('No change, ₹1,26,378')).toBeTruthy();
    expect(screen.getByText('Payment terms changed')).toBeTruthy();
    expect(screen.getByText(from.payment_terms)).toBeTruthy();
    expect(screen.queryByTestId('changes-added')).toBeNull();
    expect(screen.getByRole('button', { name: 'Accept changes' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask for changes' })).toBeNull();
  });
});
