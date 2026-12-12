import { fireEvent, screen } from '@testing-library/react-native';
import type { HomeProjectDetail } from '@tatva/contracts';
import { router } from 'expo-router';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { flush, isDisabled, wrap } from '../project-record/testing';
import { Text } from '../Text';
import { useNewProject } from './NewProjectSheet';

/** 020: the "New project" sheet behind the Projects/Spine screen's "+". */
type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
const mockOffline = jest.fn(() => false);
jest.mock('@/lib/connection', () => ({
  ...jest.requireActual<object>('@/lib/connection'),
  useOfflineGate: (reason = 'You are offline') => {
    const offline = mockOffline();
    return { disabled: offline, reason: offline ? reason : undefined };
  },
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const PID = '00000000-0000-4000-8000-0000000000a1';
const detail = (o: Partial<HomeProjectDetail> = {}): HomeProjectDetail => ({
  id: PID,
  name: 'Our flat',
  archived: false,
  plan_count: 0,
  updated_at: '2026-11-25T06:00:00.000Z',
  cover: null,
  brief: null,
  requirements: null,
  design: null,
  plans: [],
  ...o,
});

function Harness() {
  const { open, sheet } = useNewProject();
  return (
    <>
      <Text onPress={open}>open</Text>
      {sheet}
    </>
  );
}

beforeEach(() => {
  mockRequest.mockReset();
  mockOffline.mockReturnValue(false);
  jest.mocked(router.push).mockClear();
});

it('blocks Create while the name is empty, and shows the reason once it has been typed and cleared', async () => {
  wrap(<Harness />);
  fireEvent.press(screen.getByText('open'));
  await flush();
  expect(screen.queryByText('Give the project a name.')).toBeNull();
  const create = screen.getByTestId('new-project-create');
  expect(isDisabled(create)).toBe(true);
  fireEvent.press(create);
  await flush();
  expect(mockRequest).not.toHaveBeenCalled();
  const field = screen.getByTestId('new-project-name');
  fireEvent.changeText(field, 'A');
  fireEvent.changeText(field, '');
  await flush();
  expect(screen.getByText('Give the project a name.')).toBeTruthy();
});

it('creates the project and opens its hub', async () => {
  mockRequest.mockResolvedValueOnce(detail());
  wrap(<Harness />);
  fireEvent.press(screen.getByText('open'));
  await flush();
  fireEvent.changeText(screen.getByTestId('new-project-name'), 'Our flat');
  fireEvent.press(screen.getByTestId('new-project-create'));
  await flush();
  expect(mockRequest).toHaveBeenCalledWith(
    '/home-projects',
    expect.objectContaining({ method: 'POST', body: { name: 'Our flat' } }),
  );
  expect(router.push).toHaveBeenCalledWith(`/home-projects/${PID}`);
  expect(screen.queryByTestId('new-project-name')).toBeNull();
});

it('shows a banner and keeps the sheet open (and the typed name) when the API call fails', async () => {
  mockRequest.mockRejectedValueOnce(new Error('network'));
  wrap(<Harness />);
  fireEvent.press(screen.getByText('open'));
  await flush();
  fireEvent.changeText(screen.getByTestId('new-project-name'), 'Our flat');
  fireEvent.press(screen.getByTestId('new-project-create'));
  await flush();
  expect(screen.getByText('That did not work. Try again.')).toBeTruthy();
  expect(screen.getByTestId('new-project-name').props.value).toBe('Our flat');
  expect(router.push).not.toHaveBeenCalled();
});

it('shows the limit line, not "Try again", when the account is at its project limit', async () => {
  mockRequest.mockRejectedValueOnce(new ApiError('DESIGN_LIMIT_REACHED', 409, 'r1', { limit: 20 }));
  wrap(<Harness />);
  fireEvent.press(screen.getByText('open'));
  await flush();
  fireEvent.changeText(screen.getByTestId('new-project-name'), 'Our flat');
  fireEvent.press(screen.getByTestId('new-project-create'));
  await flush();
  expect(
    screen.getByText(
      'You have 20 home projects, the most allowed for now. Archive or delete one to start another.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText('That did not work. Try again.')).toBeNull();
});

it('disables Create while offline, with the shared offline reason', async () => {
  mockOffline.mockReturnValue(true);
  wrap(<Harness />);
  fireEvent.press(screen.getByText('open'));
  await flush();
  fireEvent.changeText(screen.getByTestId('new-project-name'), 'Our flat');
  const create = screen.getByTestId('new-project-create');
  expect(isDisabled(create)).toBe(true);
  fireEvent.press(create);
  await flush();
  expect(mockRequest).not.toHaveBeenCalled();
  expect(screen.getByText('You are offline')).toBeTruthy();
});
