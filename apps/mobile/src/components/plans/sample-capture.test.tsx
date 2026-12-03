import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SAMPLE_COPY } from '@/lib/spec-samples';
import { SampleCaptureScreen } from './SampleCaptureScreen';

/**
 * Scenario 2 W3.02: the phone sample screen. A writer takes the sample photo and sends it; a failed
 * send keeps the sample and the uploaded file, so the retry records the same photo once (AC-07).
 * The homeowner sees the photo with the line as its alt text and approves. The API, the camera and
 * the upload are mocked.
 */
const PLAN = '11111111-1111-4111-8111-111111111111';
const LINE = '22222222-2222-4222-8222-222222222222';
const SAMPLE = '66666666-6666-4666-8666-666666666666';

const line = (over: object = {}) => ({
  id: LINE,
  plan_id: PLAN,
  subject_kind: 'wall_face',
  subject_id: 'room1:w1:0',
  room_id: 'room1',
  orphan: false,
  state: 'proposed',
  requires_exact: true,
  sheen: null,
  coats: null,
  notes: null,
  proposed_at_version: 2,
  locked_at_version: null,
  product: {
    kind: 'colour',
    maker: 'Fixture Paints',
    code: 'FX 1001',
    sku: null,
    name: 'Chalk',
    finish: 'maker',
    family: 'paint',
    size_mm: null,
    sheen: 'eggshell',
    source: 'maker_published: card',
    retired: false,
  },
  availability: null,
  updated_at: '2026-12-03T06:00:00.000000Z',
  sample_state: 'none',
  sample: null,
  ...over,
});
const list = (over: object, lines: unknown[]) => ({
  current_version: 2,
  project_id: '55555555-5555-4555-8555-555555555555',
  can_write: true,
  can_decide_samples: false,
  lines,
  subjects: [],
  ...over,
});

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), canGoBack: () => true },
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

const mockApi = {
  list: jest.fn<Promise<unknown>, unknown[]>(),
  request: jest.fn<Promise<unknown>, unknown[]>(),
  record: jest.fn<Promise<unknown>, unknown[]>(),
  decide: jest.fn<Promise<unknown>, unknown[]>(),
};
jest.mock('@/lib/spec-samples', () => ({
  ...jest.requireActual<object>('@/lib/spec-samples'),
  samplesApi: {
    list: (...a: unknown[]) => mockApi.list(...a),
    request: (...a: unknown[]) => mockApi.request(...a),
    record: (...a: unknown[]) => mockApi.record(...a),
    decide: (...a: unknown[]) => mockApi.decide(...a),
  },
}));
const mockUpload = jest.fn<Promise<unknown>, unknown[]>();
jest.mock('@/lib/upload', () => ({ uploadFile: (...a: unknown[]) => mockUpload(...a) }));
jest.mock('@/lib/room-photo', () => ({
  pickRoomPhoto: () => Promise.resolve({ uri: 'file:///sample.jpg', mime: 'image/jpeg', size: 1 }),
}));

beforeEach(() => {
  jest.clearAllMocks();
});

it('takes the photo, and a retry after a failed send records the same photo once', async () => {
  mockApi.list.mockResolvedValue(list({}, [line()]));
  mockApi.request.mockResolvedValue({ id: SAMPLE });
  mockUpload.mockResolvedValue({ fileId: 'f-1' });
  mockApi.record.mockRejectedValueOnce(new Error('weak network')).mockResolvedValueOnce({});
  render(<SampleCaptureScreen planId={PLAN} />);
  expect(await screen.findByText(SAMPLE_COPY.state.none)).toBeTruthy();
  expect(screen.getByText(SAMPLE_COPY.screenNote)).toBeTruthy();
  fireEvent.press(screen.getByText(SAMPLE_COPY.record));
  fireEvent.press(screen.getByText(SAMPLE_COPY.takePhoto));
  await waitFor(() =>
    expect(screen.getAllByLabelText(/Sample photo: Fixture Paints/)).toHaveLength(1),
  );
  fireEvent.press(screen.getByTestId('send-sample'));
  expect(await screen.findByText(SAMPLE_COPY.uploadFailed)).toBeTruthy();
  fireEvent.press(screen.getByText(SAMPLE_COPY.retry));
  await waitFor(() => expect(mockApi.record).toHaveBeenCalledTimes(2));
  expect(mockApi.request).toHaveBeenCalledTimes(1);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockUpload).toHaveBeenCalledWith(expect.anything(), 'spec_sample');
  expect(mockApi.record.mock.calls[1]![2]).toBe(SAMPLE);
  expect(mockApi.record.mock.calls[1]![3]).toEqual({ file_id: 'f-1' });
});

it('the homeowner sees the photo with the line as its alt text and approves', async () => {
  mockApi.list.mockResolvedValue(
    list({ can_write: false, can_decide_samples: true }, [
      line({
        sample_state: 'recorded',
        sample: {
          id: SAMPLE,
          line_id: LINE,
          state: 'recorded',
          requested_at: '2026-12-03T06:00:00.000000Z',
          recorded_at: '2026-12-03T07:00:00.000000Z',
          note: null,
          batch_ref: null,
          photo_url: null,
          photo_path: `/files/${SAMPLE}/content?variant=display&exp=1&sig=a`,
          stale: false,
          reject_reason: null,
          approval: null,
        },
      }),
    ]),
  );
  mockApi.decide.mockResolvedValue({});
  render(<SampleCaptureScreen planId={PLAN} />);
  expect(await screen.findByText(SAMPLE_COPY.state.recorded)).toBeTruthy();
  expect(screen.getByLabelText(/Sample photo: Fixture Paints, FX 1001 Chalk/)).toBeTruthy();
  expect(screen.queryByText(SAMPLE_COPY.record)).toBeNull();
  fireEvent.press(screen.getByText(SAMPLE_COPY.approve));
  await waitFor(() =>
    expect(mockApi.decide).toHaveBeenCalledWith(expect.any(String), SAMPLE, true, undefined),
  );
});
