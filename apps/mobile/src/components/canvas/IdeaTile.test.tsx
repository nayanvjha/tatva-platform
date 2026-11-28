import { fireEvent, screen } from '@testing-library/react-native';
import { Image } from 'react-native';
import { rgbaToThumbHash } from 'thumbhash';
import { IdeaTile } from './IdeaTile';
import { hitArea, pressedStyle, styleOf, TARGET, wrap } from './test-utils';

const mockReduce = { value: false };
jest.mock('@/lib/use-reduced-motion', () => ({ useReducedMotion: () => mockReduce.value }));

const image = { uri: 'https://example.test/w400/a.webp', width: 1200, height: 1600 };
const base = {
  image,
  room: 'Bedroom',
  professional: 'Kavya R.',
  width: 180,
  onPress: jest.fn(),
  onSave: jest.fn(),
};

afterEach(() => {
  mockReduce.value = false;
  jest.clearAllMocks();
});

describe('IdeaTile', () => {
  it('is named "{room}, by {professional}, not saved" and opens the idea on press', () => {
    wrap(<IdeaTile {...base} />);
    const tile = screen.getByRole('button', { name: 'Bedroom, by Kavya R., not saved' });
    fireEvent.press(tile);
    expect(base.onPress).toHaveBeenCalledTimes(1);
  });

  it('puts the caption under the tile in two lines: room, then maker (resolution R1)', () => {
    wrap(<IdeaTile {...base} />);
    expect(screen.getByText('Bedroom')).toBeTruthy();
    expect(screen.getByText('Kavya R.')).toBeTruthy();
  });

  it('reserves its exact height from the stored size before the image loads', () => {
    wrap(<IdeaTile {...base} />);
    const photo = styleOf(screen.getByTestId('idea-photo'));
    expect(photo.width).toBe(180);
    expect(photo.height).toBeCloseTo(180 / (3 / 4)); // 3:4 portrait, 240
  });

  it('clamps a 9:16 photograph to 3:4 and a very wide one to 4:3', () => {
    const { rerender } = wrap(
      <IdeaTile {...base} image={{ ...image, width: 900, height: 1600 }} />,
    );
    expect(styleOf(screen.getByTestId('idea-photo')).height).toBeCloseTo(240);
    rerender(<IdeaTile {...base} image={{ ...image, width: 2100, height: 900 }} />);
    expect(styleOf(screen.getByTestId('idea-photo')).height).toBeCloseTo(180 / (4 / 3));
  });

  it('saves from a 44 point control with its own name, and says when it is saved', () => {
    const { rerender } = wrap(<IdeaTile {...base} />);
    const save = screen.getByRole('button', { name: 'Save Bedroom to a board' });
    expect(hitArea(save).w).toBeGreaterThanOrEqual(TARGET);
    expect(hitArea(save).h).toBeGreaterThanOrEqual(TARGET);
    fireEvent.press(save);
    expect(base.onSave).toHaveBeenCalledTimes(1);
    expect(base.onPress).not.toHaveBeenCalled();

    rerender(<IdeaTile {...base} saved />);
    expect(screen.getByRole('button', { name: 'Bedroom, by Kavya R., saved' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bedroom is saved. Change board' })).toBeTruthy();
  });

  it('shows the blurred thumbhash under the photo when it has one, and nothing flat or shimmering', () => {
    const rgba = new Uint8Array(4 * 4 * 4).fill(200);
    const hash = Buffer.from(rgbaToThumbHash(4, 4, rgba)).toString('base64');
    wrap(<IdeaTile {...base} image={{ ...image, placeholderHash: hash }} />);
    const uris = screen
      .UNSAFE_getAllByType(Image)
      .map((i) => (i.props.source as { uri: string }).uri);
    expect(uris[0]!.startsWith('data:image/png;base64,')).toBe(true);
    expect(uris[1]).toBe(image.uri);
  });

  it('draws only the photo on sunken ground when there is no hash', () => {
    wrap(<IdeaTile {...base} />);
    expect(screen.UNSAFE_getAllByType(Image)).toHaveLength(1);
  });

  it('shows "Tap to try again" when the image fails, and a press retries instead of opening', () => {
    wrap(<IdeaTile {...base} />);
    fireEvent(screen.UNSAFE_getAllByType(Image)[0]!, 'error');
    expect(screen.getByText('Tap to try again')).toBeTruthy();
    expect(screen.getByText('Bedroom')).toBeTruthy(); // the caption stays
    fireEvent.press(screen.getByRole('button', { name: 'Bedroom, by Kavya R., not saved' }));
    expect(base.onPress).not.toHaveBeenCalled();
    expect(screen.queryByText('Tap to try again')).toBeNull();
  });

  it('draws the AITag only when told the image is Tatva AI-made', () => {
    const { rerender } = wrap(<IdeaTile {...base} />);
    expect(screen.queryByLabelText('Made with Tatva AI')).toBeNull();
    rerender(<IdeaTile {...base} aiTag />);
    expect(screen.getByLabelText('Made with Tatva AI')).toBeTruthy();
  });

  it('scales on press, and not when the phone asks for reduced motion', () => {
    const { rerender } = wrap(<IdeaTile {...base} />);
    const tile = () => screen.getByRole('button', { name: 'Bedroom, by Kavya R., not saved' });
    expect(pressedStyle(tile()).transform).toEqual([{ scale: 0.98 }]);

    mockReduce.value = true;
    rerender(<IdeaTile {...base} />);
    expect(pressedStyle(tile()).transform).toBeUndefined();
  });
});
