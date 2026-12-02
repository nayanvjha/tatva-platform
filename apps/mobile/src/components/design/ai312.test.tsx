import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  REVISION_REASON_CONSENT_WORDS,
  REVISION_REASON_LABELS,
  REVISION_REASON_PROMPT,
  REVISION_REASON_SKIP,
  REVISION_REASON_THANKS,
} from '@tatva/contracts';
import { RevisionReasonPicker } from './RevisionReasonPicker';

// AI3-12: the one-tap revision reason picker a professional sees after saving version 2 or later.

jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

describe('AI3-12 RevisionReasonPicker', () => {
  it('asks why, says what Tatva keeps, and offers the six reasons and Skip', () => {
    render(<RevisionReasonPicker send={() => Promise.resolve()} onDone={() => undefined} />);
    expect(screen.getByText(REVISION_REASON_PROMPT)).toBeTruthy();
    expect(screen.getByText(REVISION_REASON_CONSENT_WORDS)).toBeTruthy();
    for (const label of Object.values(REVISION_REASON_LABELS))
      expect(screen.getByLabelText(label)).toBeTruthy();
    expect(screen.getByText(REVISION_REASON_SKIP)).toBeTruthy();
  });

  it('one tap sends that code once and thanks; further taps send nothing', async () => {
    const send = jest.fn(() => Promise.resolve());
    render(<RevisionReasonPicker send={send} onDone={() => undefined} />);
    fireEvent.press(screen.getByTestId('revision-reason-clearance'));
    fireEvent.press(screen.getByTestId('revision-reason-budget'));
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('clearance');
    expect(screen.getByText(REVISION_REASON_THANKS)).toBeTruthy();
  });

  it('Skip sends nothing and closes', () => {
    const send = jest.fn(() => Promise.resolve());
    const onDone = jest.fn();
    render(<RevisionReasonPicker send={send} onDone={onDone} />);
    fireEvent.press(screen.getByText(REVISION_REASON_SKIP));
    expect(send).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a failed send closes quietly (the design is already saved)', async () => {
    const onDone = jest.fn();
    render(
      <RevisionReasonPicker send={() => Promise.reject(new Error('offline'))} onDone={onDone} />,
    );
    fireEvent.press(screen.getByTestId('revision-reason-style'));
    await flush();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(REVISION_REASON_THANKS)).toBeNull();
  });
});
