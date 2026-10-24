import { act, render } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { usePolling } from './use-polling';

/** The 10-second thread poll (MVP-D-014, P9.10-2) with fake timers. */

let listener: ((s: AppStateStatus) => void) | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  listener = null;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_e, fn) => {
    listener = fn;
    return { remove: jest.fn() };
  });
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function Poller({ fn, enabled }: { fn: () => Promise<unknown>; enabled: boolean }) {
  usePolling(fn, { enabled, intervalMs: 10_000, maxBackoffMs: 40_000 });
  return null;
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('usePolling', () => {
  it('polls at once and every 10 s while enabled, and stops when disabled', async () => {
    const fn = jest.fn(() => Promise.resolve());
    const view = render(<Poller fn={fn} enabled />);
    await flush();
    expect(fn).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    await flush();
    expect(fn).toHaveBeenCalledTimes(2);
    view.rerender(<Poller fn={fn} enabled={false} />);
    await act(async () => {
      jest.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('stops in the background and polls at once on return', async () => {
    const fn = jest.fn(() => Promise.resolve());
    render(<Poller fn={fn} enabled />);
    await flush();
    act(() => listener!('background'));
    await act(async () => {
      jest.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(fn).toHaveBeenCalledTimes(1);
    act(() => listener!('active'));
    await flush();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('never overlaps a slow poll', async () => {
    let release: () => void = () => undefined;
    const fn = jest.fn(() => new Promise<void>((r) => (release = r)));
    render(<Poller fn={fn} enabled />);
    await flush();
    await act(async () => {
      jest.advanceTimersByTime(30_000);
      await Promise.resolve();
    });
    expect(fn).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    await flush();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('backs off after failures and resets after a success', async () => {
    let fail = true;
    const fn = jest.fn(() => (fail ? Promise.reject(new Error('offline')) : Promise.resolve()));
    render(<Poller fn={fn} enabled />);
    await flush();
    expect(fn).toHaveBeenCalledTimes(1);
    // One failure: the next poll waits 20 s, not 10 s.
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(fn).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    await flush();
    expect(fn).toHaveBeenCalledTimes(2);
    fail = false;
    // Two failures: 40 s (the cap).
    await act(async () => {
      jest.advanceTimersByTime(40_000);
      await Promise.resolve();
    });
    await flush();
    expect(fn).toHaveBeenCalledTimes(3);
    await act(async () => {
      jest.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    await flush();
    expect(fn).toHaveBeenCalledTimes(4);
  });
});
