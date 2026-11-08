import { fireEvent, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ComposerMenu } from '@/components/messaging/ComposerMenu';
import type * as ApiModule from '@/lib/api';
import { ApiError } from '@/lib/api';
import { AT, BOARD, CONV, PID, project } from './fixtures';
import { StartProjectScreen } from './StartProjectScreen';
import { flush, isDisabled, wrap } from './testing';

/** PR1.3 PR-10 Start a project: the Tools menu row, the form, the title error, not available. */

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const detail = (status = 'active') => ({
  id: CONV,
  status,
  origin: 'enquiry',
  counterpart: { kind: 'homeowner', name: 'Priya Sharma', is_former_member: false },
  category: null,
  locality: null,
  last_message: null,
  last_message_at: AT,
  unread_count: 0,
  can_send: true,
  read_only_reason: null,
  has_open_consultation: false,
  created_at: AT,
  enquiry_at: AT,
  declined: null,
  reenquiry_after: null,
  can_decline: false,
  counterpart_last_read_at: null,
  consultations: [],
});
let conv = detail();
let create: () => Promise<unknown>;

beforeEach(() => {
  jest.clearAllMocks();
  conv = detail();
  create = () => Promise.resolve(project({ my_side: 'professional' }));
  mockRequest.mockImplementation((path) => {
    if (path === `/conversations/${CONV}`) return Promise.resolve(conv);
    if (path === `/conversations/${CONV}/pro-tools`)
      return Promise.resolve({
        shared_boards: [{ board_id: BOARD, name: 'Warm wood kitchen', item_count: 4 }],
      });
    if (path === `/conversations/${CONV}/projects`) return create();
    return Promise.reject(new Error(`unexpected ${path}`));
  });
});

const show = async () => {
  wrap(<StartProjectScreen conversationId={CONV} />);
  await flush();
};

describe('PR-10 Tools menu', () => {
  const menu = (project: { openTitle: string | null } | null, onStart = jest.fn()) =>
    wrap(
      <ComposerMenu
        visible
        pro
        first="Priya"
        boards={false}
        onClose={jest.fn()}
        onCallLink={jest.fn()}
        onShareBoard={jest.fn()}
        project={project}
        onStartProject={onStart}
      />,
    );

  it('shows "Start a project" while the switch is on and the conversation is active', () => {
    const onStart = jest.fn();
    menu({ openTitle: null }, onStart);
    expect(screen.getByText('An estimate Priya can accept, kept with this chat')).toBeTruthy();
    fireEvent.press(screen.getByTestId('tools-start-project'));
    expect(onStart).toHaveBeenCalled();
  });

  it('is disabled with the reason when an open project exists', () => {
    const onStart = jest.fn();
    menu({ openTitle: 'Kitchen and living room' }, onStart);
    expect(
      screen.getByText('Priya already has an open project with you: Kitchen and living room'),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('tools-start-project'));
    expect(onStart).not.toHaveBeenCalled();
  });

  it('is hidden when the switch is off, or the conversation is new or blocked', () => {
    menu(null);
    expect(screen.queryByTestId('tools-start-project')).toBeNull();
  });
});

describe('PR-10 form', () => {
  it('Form: the name with its counter, a board shared here, the design row; creates and opens PR-11', async () => {
    await show();
    expect(
      screen.getByText('For Priya Sharma. Nothing is shown until you send the first estimate.'),
    ).toBeTruthy();
    expect(
      screen.getByText('Only Priya can link a design. Ask in the chat if you need sizes.'),
    ).toBeTruthy();
    expect(screen.getByText('Boards Priya shared in this chat.')).toBeTruthy();
    expect(isDisabled(screen.getByRole('button', { name: 'Create and write estimate' }))).toBe(
      true,
    );
    fireEvent.changeText(screen.getByTestId('start-name'), 'Kitchen and living room');
    fireEvent.press(screen.getByTestId('start-create'));
    await flush();
    expect(mockRequest).toHaveBeenCalledWith(
      `/conversations/${CONV}/projects`,
      expect.objectContaining({ method: 'POST', body: { title: 'Kitchen and living room' } }),
    );
    expect(router.replace).toHaveBeenCalledWith(`/record/${PID}/edit`);
  });

  it('Name error: BLOCKED_TEXT shows under the field', async () => {
    create = () => Promise.reject(new ApiError('BLOCKED_TEXT', 422, 'r'));
    await show();
    fireEvent.changeText(screen.getByTestId('start-name'), 'Photos at www.example.in');
    fireEvent.press(screen.getByTestId('start-create'));
    await flush();
    expect(
      screen.getByText('Remove phone numbers and links. Share them in the chat instead.'),
    ).toBeTruthy();
  });

  it('An open project already: the server refusal is shown', async () => {
    create = () =>
      Promise.reject(new ApiError('PROJECT_STATE', 409, 'r', { reason: 'open_project' }));
    await show();
    fireEvent.changeText(screen.getByTestId('start-name'), 'Second job');
    fireEvent.press(screen.getByTestId('start-create'));
    await flush();
    expect(screen.getByText('There is already an open project here.')).toBeTruthy();
  });

  it('Conversation not active: blocked, no create', async () => {
    conv = detail('new');
    await show();
    expect(screen.getByText('A project can start once the conversation is active.')).toBeTruthy();
    expect(isDisabled(screen.getByRole('button', { name: 'Create and write estimate' }))).toBe(
      true,
    );
  });
});
