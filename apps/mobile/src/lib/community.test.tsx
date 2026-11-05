import { act, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import type * as ApiModule from '@/lib/api';
import { NetworkError } from '@/lib/api';
import {
  refreshCommunityStatus,
  resetCommunityStatus,
  useCommunityEnabled,
  useCommunityStatus,
} from './community';

/** Community Phase 1 skeleton (D-TC-31): the switch hook reads on, off and a failed read. */

type RequestOpts = { method?: string };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});

function Probe() {
  const s = useCommunityStatus();
  const on = useCommunityEnabled();
  return (
    <Text testID="probe">{`${on ? 'on' : 'off'} ${s.foryou ? 'foryou' : '-'} ${s.web ? 'web' : '-'} ${s.loaded ? 'loaded' : 'waiting'}`}</Text>
  );
}

beforeEach(() => {
  resetCommunityStatus();
  mockRequest.mockReset();
});

describe('useCommunityEnabled', () => {
  it('reads GET /community/status once and shows the switches when on', async () => {
    mockRequest.mockResolvedValue({ enabled: true, foryou: false, web: true });
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('on - web loaded'));
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockRequest.mock.calls[0]![0]).toBe('/community/status');
  });

  it('stays off when the server says off', async () => {
    mockRequest.mockResolvedValue({ enabled: false, foryou: false, web: false });
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('off - - loaded'));
  });

  it('defaults off on a network failure, then turns on when a later read answers', async () => {
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    render(<Probe />);
    await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('probe')).toHaveTextContent('off - - waiting');
    mockRequest.mockResolvedValueOnce({ enabled: true, foryou: true, web: false });
    await act(async () => {
      await refreshCommunityStatus();
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('on foryou - loaded');
  });

  it('keeps the last answer when a later read fails', async () => {
    mockRequest.mockResolvedValueOnce({ enabled: true, foryou: false, web: false });
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId('probe')).toHaveTextContent('on - - loaded'));
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    await act(async () => {
      await refreshCommunityStatus();
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('on - - loaded');
  });
});
