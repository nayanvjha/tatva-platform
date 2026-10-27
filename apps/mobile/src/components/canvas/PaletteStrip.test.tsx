import { fireEvent, screen } from '@testing-library/react-native';
import { PaletteStrip } from './PaletteStrip';
import { hitArea, styleOf, TARGET, wrap } from './test-utils';

const colours = ['#EFE6D6', '#7D5D2E', '#1E1D1A', '#6F7358', '#F9F6EE'].map((hex, i) => ({
  hex,
  weight: 1 / (i + 1),
}));

describe('PaletteStrip', () => {
  it('shows the label and one swatch per colour, each named in text', () => {
    wrap(<PaletteStrip colours={colours} onPress={jest.fn()} />);
    expect(screen.getByText('Colours on this board')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Colour #EFE6D6' })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(5);
  });

  it('keeps at most eight colours', () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({
      hex: `#${(i + 10).toString(16).padStart(2, '0')}2233`,
      weight: 1,
    }));
    wrap(<PaletteStrip colours={ten} onPress={jest.fn()} />);
    expect(screen.getAllByRole('button')).toHaveLength(8);
  });

  it('hides itself with fewer than three colours', () => {
    wrap(<PaletteStrip colours={colours.slice(0, 2)} />);
    expect(screen.queryByTestId('palette-strip')).toBeNull();
  });

  it('draws eight empty outlines while the colours are being computed', () => {
    wrap(<PaletteStrip colours={[]} loading />);
    expect(screen.getAllByTestId('palette-loading')).toHaveLength(8);
    expect(screen.getByText('Colours on this board')).toBeTruthy();
  });

  it('drops a colour that is not a six-digit hex rather than drawing a wrong one', () => {
    wrap(
      <PaletteStrip
        colours={[...colours.slice(0, 3), { hex: 'red', weight: 1 }, { hex: '#12', weight: 1 }]}
        onPress={jest.fn()}
      />,
    );
    expect(screen.getAllByRole('button')).toHaveLength(3);
  });

  it('fills each swatch with its colour, with a hairline so a pale one shows on ivory', () => {
    wrap(<PaletteStrip colours={colours} onPress={jest.fn()} />);
    const pale = styleOf(screen.getByRole('button', { name: 'Colour #F9F6EE' }));
    expect(pale.backgroundColor).toBe('#F9F6EE');
    expect(pale.borderWidth).toBeGreaterThan(0);
  });

  it('reports the tapped colour and keeps a 44 point target on a 32 point swatch', () => {
    const onPress = jest.fn();
    wrap(<PaletteStrip colours={colours} onPress={onPress} />);
    const swatch = screen.getByRole('button', { name: 'Colour #7D5D2E' });
    fireEvent.press(swatch);
    expect(onPress).toHaveBeenCalledWith('#7D5D2E');
    expect(hitArea(swatch).w).toBeGreaterThanOrEqual(TARGET);
    expect(hitArea(swatch).h).toBeGreaterThanOrEqual(TARGET);
  });

  it('is plain text, not buttons, when nothing handles a tap', () => {
    wrap(<PaletteStrip colours={colours} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('offers the info button that explains where the colours come from', () => {
    const onInfo = jest.fn();
    wrap(<PaletteStrip colours={colours} onInfo={onInfo} />);
    fireEvent.press(screen.getByRole('button', { name: 'About these colours' }));
    expect(onInfo).toHaveBeenCalledTimes(1);
  });
});
