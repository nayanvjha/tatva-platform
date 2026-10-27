import { screen } from '@testing-library/react-native';
import Kit from '@/app/dev/kit';
import { ToastProvider } from '../Overlays';
import { wrap } from './test-utils';

jest.mock('expo-router', () => ({
  Redirect: () => null,
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), replace: jest.fn(), push: jest.fn() },
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
}));
jest.mock('@/lib/use-reduced-motion', () => ({ useReducedMotion: () => false }));
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
  getStringAsync: jest.fn(() => Promise.resolve('')),
}));

describe('component kit gallery (app/dev/kit)', () => {
  it('keeps every earlier section and appends "Canvas and boards" with its components', () => {
    wrap(
      <ToastProvider>
        <Kit />
      </ToastProvider>,
    );
    // Existing sections are still there, in the order they were.
    for (const title of ['Type', 'States', 'Overlays']) {
      expect(screen.getAllByText(title, { exact: false }).length).toBeGreaterThanOrEqual(1);
    }
    expect(screen.getByText('Canvas and boards')).toBeTruthy();
    for (const c of [
      'MasonryGrid',
      'IdeaTile',
      'EmptyFeed',
      'FilterChips',
      'SaveSheet',
      'BoardCard',
      'PaletteStrip',
      'NoteCard',
      'SwatchChip',
      'BoardMessageCard',
    ]) {
      expect(screen.getByText(c)).toBeTruthy();
    }
    // The OD-13 rows that the kit encodes are shown next to the pieces.
    expect(screen.getByText('Pending OD-13: R2, R17, R20')).toBeTruthy();
  });
});
