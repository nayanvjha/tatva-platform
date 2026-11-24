import { render, screen } from '@testing-library/react-native';
import { BrandMark, Icon, iconPhase } from '@tatva/icons/native';
import { TabIcon } from './TabBar';

describe('registry Icon (G-02)', () => {
  it('is hidden from assistive tech without a label', () => {
    render(<Icon name="search" testID="i" />);
    const el = screen.getByTestId('i', { includeHiddenElements: true });
    expect(el.props.accessible).toBe(false);
    expect(el.props.accessibilityElementsHidden).toBe(true);
    expect(el.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.queryByRole('image')).toBeNull();
  });

  it('is an image with its accessible name when labelled', () => {
    render(<Icon name="search" label="Search" />);
    expect(screen.getByRole('image', { name: 'Search' })).toBeTruthy();
  });

  it('renders a legacy glyph for a name with no drawing yet, labelled the same way', () => {
    expect(iconPhase('archive')).toBe('legacy');
    render(<Icon name="archive" label="Archive" />);
    expect(screen.getByRole('image', { name: 'Archive' })).toBeTruthy();
  });

  it('fills the selected tab icon (section 6)', () => {
    const { UNSAFE_getByProps, rerender } = render(<TabIcon icon="home" focused={false} />);
    expect(UNSAFE_getByProps({ name: 'home' }).props.filled).toBe(false);
    rerender(<TabIcon icon="home" focused />);
    expect(UNSAFE_getByProps({ name: 'home' }).props.filled).toBe(true);
  });

  it('draws the wordmark from SVG as an image named Tatva', () => {
    render(<BrandMark kind="wordmark" height={24} />);
    expect(screen.getByRole('image', { name: 'Tatva' })).toBeTruthy();
  });
});
