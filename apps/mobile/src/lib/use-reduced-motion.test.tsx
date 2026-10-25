import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Text } from 'react-native';
import { useReducedMotion } from './use-reduced-motion';

function Probe() {
  return <Text>{useReducedMotion() ? 'reduced' : 'full'}</Text>;
}

afterEach(() => jest.restoreAllMocks());

describe('useReducedMotion', () => {
  it('starts as full motion and follows the phone setting once it answers', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    render(<Probe />);
    expect(screen.getByText('full')).toBeTruthy();
    await act(() => Promise.resolve());
    expect(screen.getByText('reduced')).toBeTruthy();
  });

  it('stays full motion when the query fails', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockRejectedValue(new Error('no'));
    render(<Probe />);
    await act(() => Promise.resolve());
    expect(screen.getByText('full')).toBeTruthy();
  });

  it('follows a change made while the screen is open', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    let emit: (v: boolean) => void = () => undefined;
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((
      _: string,
      cb: (v: boolean) => void,
    ) => {
      emit = cb;
      return { remove: jest.fn() };
    }) as never);
    render(<Probe />);
    await act(() => Promise.resolve());
    act(() => emit(true));
    expect(screen.getByText('reduced')).toBeTruthy();
  });
});
