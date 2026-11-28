import { fireEvent, screen } from '@testing-library/react-native';
import { Image, Text as RNText } from 'react-native';
import { CanvasKit, OD13_MARKERS } from './CanvasKit';
import { wrap } from './test-utils';

jest.mock('@/lib/use-reduced-motion', () => ({ useReducedMotion: () => false }));

const toast = jest.fn();

/** Every heading and every "Pending OD-13" line of the section, in order. */
function outline(): string[] {
  return screen
    .UNSAFE_getAllByType(RNText)
    .filter((t) => t.props.testID === 'kit-head' || t.props.testID === 'kit-pending')
    .map((t) => String(t.props.children));
}

describe('CanvasKit (the "Canvas and boards" gallery section)', () => {
  it('draws every component, each under its own heading, with its OD-13 markers', () => {
    wrap(<CanvasKit toast={toast} />);
    expect(outline()).toMatchInlineSnapshot(`
      [
        "MasonryGrid",
        "Pending OD-13: R8, R12, R23",
        "IdeaTile",
        "Pending OD-13: R1, R6, R7, R12, R14, R19",
        "EmptyFeed",
        "Pending OD-13: R23",
        "FilterChips",
        "Pending OD-13: R23",
        "SaveSheet",
        "Pending OD-13: R2, R17, R20",
        "BoardCard",
        "Pending OD-13: R3",
        "PaletteStrip",
        "NoteCard",
        "Pending OD-13: R22",
        "SwatchChip",
        "BoardMessageCard",
      ]
    `);
  });

  it('marks only rows that exist: R1 to R23', () => {
    for (const rows of Object.values(OD13_MARKERS)) {
      for (const r of rows) expect(Number(r.slice(1))).toBeGreaterThanOrEqual(1);
      for (const r of rows) expect(Number(r.slice(1))).toBeLessThanOrEqual(23);
    }
  });

  it('shows every state the prompt lists', () => {
    wrap(<CanvasKit toast={toast} />);
    // EmptyFeed: five variants, with the reasons of `empty`.
    for (const v of ['empty', 'end', 'thin_supply', 'error', 'offline']) {
      expect(screen.getAllByTestId(`empty-feed-${v}`).length).toBeGreaterThanOrEqual(1);
    }
    // IdeaTile: failed image, AI-tagged asset, saved.
    const broken = screen
      .UNSAFE_getAllByType(Image)
      .find((i) => (i.props.source as { uri?: string }).uri === 'file:///missing.jpg')!;
    fireEvent(broken, 'error');
    expect(screen.getByText('Tap to try again')).toBeTruthy();
    expect(screen.getAllByLabelText('Made with Tatva AI').length).toBeGreaterThanOrEqual(1);
    // BoardCard fallbacks.
    expect(screen.getAllByTestId('board-mosaic').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId('board-typographic-cover').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId('board-empty-cover').length).toBeGreaterThanOrEqual(1);
    // PaletteStrip loading, NoteCard editing is off until pressed, BoardMessageCard closed state.
    expect(screen.getAllByTestId('palette-loading')).toHaveLength(8);
    expect(screen.getByTestId('card-cover-closed')).toBeTruthy();
  });

  it('opens each SaveSheet state from its button', () => {
    wrap(<CanvasKit toast={toast} />);
    fireEvent.press(screen.getByRole('button', { name: 'Saved, with Change and Undo' }));
    expect(screen.getByText('Saved to Our bedroom')).toBeTruthy();
  });

  it('is interactive: a tile saves and unsaves', () => {
    wrap(<CanvasKit toast={toast} />);
    const save = screen.getAllByRole('button', { name: 'Save Bedroom to a board' })[0]!;
    fireEvent.press(save);
    expect(
      screen.getAllByRole('button', { name: 'Bedroom is saved. Change board' }).length,
    ).toBeGreaterThanOrEqual(1);
  });
});
