import { fireEvent, render, screen } from '@testing-library/react-native';
import { Share } from 'react-native';
import { ErrorBoundary } from '@/app/_layout';
import { CRASH_COPY, CrashScreen, crashDetails } from './CrashScreen';

jest.mock('expo-router', () => ({
  Stack: Object.assign(() => null, { Screen: () => null, Protected: () => null }),
  router: { push: jest.fn() },
  usePathname: () => '/',
  useSegments: () => [],
}));

/** The root error boundary: a screen that throws while drawing shows this instead of closing the app. */
describe('CrashScreen', () => {
  const error = new TypeError("Cannot read property 'title' of undefined");

  it('names the error in the details', () => {
    expect(crashDetails(error)).toMatch(/^TypeError: Cannot read property 'title' of undefined/);
  });

  it('shows the copy and the details, retries, and shares the details', () => {
    const onRetry = jest.fn();
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' });
    render(<CrashScreen error={error} onRetry={onRetry} />);
    expect(screen.getByRole('header', { name: CRASH_COPY.title })).toBeTruthy();
    expect(screen.getByText(/Cannot read property 'title' of undefined/)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: CRASH_COPY.retry }));
    expect(onRetry).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: CRASH_COPY.share }));
    expect(share).toHaveBeenCalledWith({ message: crashDetails(error) });
  });

  it('is the root layout error boundary', () => {
    const retry = jest.fn().mockResolvedValue(undefined);
    render(<ErrorBoundary error={error} retry={retry} />);
    fireEvent.press(screen.getByRole('button', { name: CRASH_COPY.retry }));
    expect(retry).toHaveBeenCalled();
  });
});
