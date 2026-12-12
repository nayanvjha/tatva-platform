import { act, fireEvent, screen } from '@testing-library/react-native';
import type { AiRunSummary, Me } from '@tatva/contracts';
import type * as Zod from 'zod';
import { AiFeedbackSheet } from '@/components/ai/AiFeedbackSheet';
import { AiHistory } from '@/components/ai/AiHistory';
import type * as ApiModule from '@/lib/api';
import { NetworkError } from '@/lib/api';
import { baseMe, emitConnection, show } from '@/lib/testing/fixtures';

// Design parity P2.8 (screens 052, 059): "What is wrong?" / "Was this useful?" on one Tatva AI
// result, written to the existing output feedback (`PATCH /ai/runs/{id}/outputs/{outputId}`).

type Opts = { method?: string; body?: unknown };
const mockRequest = jest.fn<Promise<unknown>, [string, Opts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return { ...actual, api: { request: (path: string, opts?: Opts) => mockRequest(path, opts) } };
});

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
}));

const mockAuth = { state: { kind: 'signed_in', me: null as unknown as Me }, setMe: jest.fn() };
jest.mock('@/lib/auth', () => {
  const { z } = jest.requireActual<typeof Zod>('zod');
  return { useAuth: () => mockAuth, NoContent: z.undefined() };
});

jest.mock('expo-file-system', () => ({
  Paths: { cache: {} },
  File: class {
    get exists() {
      return false;
    }
    create() {}
    write() {}
    text() {
      return Promise.resolve('');
    }
    delete() {}
  },
}));

const RUN = '00000000-0000-4000-8000-0000000005aa';
const OUT = '00000000-0000-4000-8000-0000000005bb';
const PATH = `/ai/runs/${RUN}/outputs/${OUT}`;
const saved = (feedback: string, text: string | null) => ({
  id: OUT,
  variant_index: 0,
  file_id: null,
  kept: false,
  feedback,
  feedback_text: text,
});

const flush = async (n = 12) => {
  await act(async () => {
    for (let i = 0; i < n; i += 1) await Promise.resolve();
  });
};
const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
  act(() => {
    fireEvent.press(el);
  });
  await flush();
};

beforeEach(() => {
  mockRequest.mockReset();
  mockAuth.state = { kind: 'signed_in', me: baseMe };
  emitConnection(true, true);
});

function sheet(mode: 'problem' | 'useful', onClose = jest.fn(), onSent = jest.fn()) {
  show(
    <AiFeedbackSheet
      visible
      onClose={onClose}
      runId={RUN}
      outputId={OUT}
      mode={mode}
      onSent={onSent}
    />,
  );
  return { onClose, onSent };
}

describe('AiFeedbackSheet', () => {
  it('052: a reason and a note are saved on the output and the sheet closes', async () => {
    mockRequest.mockResolvedValue(saved('changed_structure', 'The window moved'));
    const { onClose, onSent } = sheet('problem');
    expect(screen.getByText('What is wrong?')).toBeTruthy();
    expect(screen.queryByText('This is good')).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await press(screen.getByRole('radio', { name: 'The shape or windows moved' }));
    fireEvent.changeText(screen.getByLabelText(/Anything else/), '  The window moved  ');
    await press(screen.getByRole('button', { name: 'Send' }));
    expect(mockRequest).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({
        method: 'PATCH',
        body: { feedback: 'changed_structure', feedback_text: 'The window moved' },
      }),
    );
    expect(onSent).toHaveBeenCalledWith(saved('changed_structure', 'The window moved'));
    expect(onClose).toHaveBeenCalled();
  });

  it('059: "This is good" is offered, and an empty note is sent as null', async () => {
    mockRequest.mockResolvedValue(saved('liked', null));
    sheet('useful');
    expect(screen.getByText('Was this useful?')).toBeTruthy();
    await press(screen.getByRole('radio', { name: 'This is good' }));
    await press(screen.getByRole('button', { name: 'Send' }));
    expect(mockRequest).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({ body: { feedback: 'liked', feedback_text: null } }),
    );
  });

  it('a failure keeps the sheet open with the note and says so', async () => {
    mockRequest.mockRejectedValue(new NetworkError('r', false));
    const { onClose } = sheet('problem');
    await press(screen.getByRole('radio', { name: 'It is not my room' }));
    fireEvent.changeText(screen.getByLabelText(/Anything else/), 'Wrong flat');
    await press(screen.getByRole('button', { name: 'Send' }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Couldn't send. Nothing was lost. Try again.")).toBeTruthy();
    expect(screen.getByDisplayValue('Wrong flat')).toBeTruthy();
  });

  it('offline turns Send off with the reason', async () => {
    sheet('problem');
    act(() => emitConnection(false, false));
    await press(screen.getByRole('radio', { name: 'It is not my room' }));
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByText("You're offline. Try again when connected.")).toBeTruthy();
  });
});

describe('AiHistory feedback entry (059)', () => {
  const run = (over: Partial<AiRunSummary>): AiRunSummary => ({
    id: RUN,
    capability: 'design_brief',
    status: 'done',
    created_at: '2026-12-12T06:00:00.000Z',
    kept_count: 0,
    cover_output_id: OUT,
    ...over,
  });

  function serve(runs: AiRunSummary[]) {
    mockRequest.mockImplementation((path: string, opts?: Opts) => {
      if (path === '/ai/status')
        return Promise.resolve({
          enabled: true,
          paused: false,
          consent: {
            required: false,
            given_at: '2026-09-29T06:00:00.000Z',
            notice_id: '00000000-0000-4000-8000-0000000000a1',
            notice_version: '1',
          },
          active_run_id: null,
          capabilities: {},
          data_processing_regions: [],
        });
      if (path.startsWith('/ai/runs?')) return Promise.resolve({ data: runs, next_cursor: null });
      if (opts?.method === 'PATCH') return Promise.resolve(saved('wrong_style', null));
      return new Promise(() => undefined);
    });
  }

  it('a finished result with an output opens the sheet and sends to that output', async () => {
    serve([run({})]);
    show(<AiHistory />);
    const open = await screen.findByRole('button', {
      name: 'Was this useful? Design brief, Sat 12 Dec 2026',
    });
    await press(open);
    await press(screen.getByRole('radio', { name: 'Not the style I asked for' }));
    await press(screen.getByRole('button', { name: 'Send' }));
    expect(mockRequest).toHaveBeenCalledWith(
      PATH,
      expect.objectContaining({
        method: 'PATCH',
        body: { feedback: 'wrong_style', feedback_text: null },
      }),
    );
    expect(await screen.findByText('Thanks. Your note was sent.')).toBeTruthy();
  });

  it('no output to note it on: no feedback button', async () => {
    serve([run({ cover_output_id: null })]);
    show(<AiHistory />);
    await screen.findByText('Design brief');
    expect(screen.queryByRole('button', { name: /^Was this useful\?/ })).toBeNull();
  });
});
