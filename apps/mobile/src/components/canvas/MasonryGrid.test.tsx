import { act, fireEvent, screen } from '@testing-library/react-native';
import { Text as RNText } from 'react-native';
import { MasonryGrid, type MasonryItem } from './MasonryGrid';
import { columnsFor } from './masonry-layout';
import { wrap } from './test-utils';

const ASPECTS = [3 / 4, 4 / 3, 1, 4 / 5, 5 / 4, 3 / 4, 1, 4 / 3];
const make = (n: number): MasonryItem[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `i${i}`,
    aspect: ASPECTS[i % ASPECTS.length]!,
    render: () => <RNText>{`tile ${i}`}</RNText>,
  }));

describe('MasonryGrid columns (never four)', () => {
  it.each([
    [360, 2],
    [390, 2],
    [768, 3],
    [1024, 3],
  ])('at %i points wide it draws %i columns', (width, columns) => {
    wrap(<MasonryGrid items={make(10)} status="loaded" listLabel="Ideas" width={width} />);
    expect(columnsFor(width)).toBe(columns);
    expect(screen.getAllByTestId('masonry-column')).toHaveLength(columns);
    expect(screen.getAllByTestId('masonry-column').length).toBeLessThanOrEqual(3);
  });

  it('gives every tile the same column width and hands it to the item', () => {
    const widths: number[] = [];
    const items: MasonryItem[] = make(4).map((it) => ({
      ...it,
      render: ({ width }) => {
        widths.push(width);
        return <RNText>x</RNText>;
      },
    }));
    wrap(<MasonryGrid items={items} status="loaded" listLabel="Ideas" width={390} />);
    // (390 - 16 * 2 - 12) / 2 = 173
    expect(new Set(widths)).toEqual(new Set([173]));
  });

  it('shows every item exactly once, in a list named for screen readers', () => {
    wrap(
      <MasonryGrid items={make(10)} status="loaded" listLabel="Ideas for Kitchen" width={390} />,
    );
    for (let i = 0; i < 10; i += 1) expect(screen.getAllByText(`tile ${i}`)).toHaveLength(1);
    expect(screen.getByLabelText('Ideas for Kitchen')).toBeTruthy();
  });

  it('keeps server order inside each column (reading order)', () => {
    const seen: number[][] = [];
    const items: MasonryItem[] = make(9).map((it, i) => ({
      ...it,
      render: ({ index }) => {
        void i;
        return <RNText>{`#${index}`}</RNText>;
      },
    }));
    wrap(<MasonryGrid items={items} status="loaded" listLabel="Ideas" width={390} />);
    for (const col of screen.getAllByTestId('masonry-column')) {
      const nums = col.findAllByType(RNText).map((t) => Number(String(t.props.children).slice(1)));
      seen.push(nums);
      expect(nums).toEqual([...nums].sort((a, b) => a - b));
    }
    expect(seen.flat().sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe('MasonryGrid states', () => {
  afterEach(() => jest.useRealTimers());

  it('first load: nothing at first, then skeleton blocks after 300 ms, no shimmer', () => {
    jest.useFakeTimers();
    wrap(<MasonryGrid items={[]} status="loading" listLabel="Ideas" width={390} />);
    expect(screen.queryByTestId('masonry-skeleton')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(screen.getByTestId('masonry-skeleton')).toBeTruthy();
    expect(screen.getByLabelText('Loading ideas')).toBeTruthy();
  });

  it('loading more: a quiet row only after one second', () => {
    jest.useFakeTimers();
    wrap(<MasonryGrid items={make(6)} status="loading" listLabel="Ideas" width={390} />);
    expect(screen.queryByText('Loading more ideas')).toBeNull();
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(screen.getByText('Loading more ideas')).toBeTruthy();
  });

  it('end of feed: the designed end, never a spinner or a loop', () => {
    wrap(
      <MasonryGrid items={make(6)} status="end" listLabel="Ideas" width={390} endRoom="Bedroom" />,
    );
    expect(
      screen.getByRole('header', { name: "You've seen every Bedroom idea so far." }),
    ).toBeTruthy();
  });

  it('error loading more: an inline row, the loaded tiles stay, Try again retries', () => {
    const onRetry = jest.fn();
    wrap(
      <MasonryGrid
        items={make(6)}
        status="error"
        listLabel="Ideas"
        width={390}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText("Couldn't load more ideas.")).toBeTruthy();
    expect(screen.getByText('tile 0')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('error on the first page: the full error with Try again', () => {
    const onRetry = jest.fn();
    wrap(<MasonryGrid items={[]} status="error" listLabel="Ideas" width={390} onRetry={onRetry} />);
    expect(screen.getByText("We couldn't load ideas.")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('empty: delegates to EmptyFeed, with the variant the screen chose', () => {
    wrap(
      <MasonryGrid
        items={[]}
        status="empty"
        listLabel="Ideas"
        width={390}
        emptyVariant="thin_supply"
      />,
    );
    expect(screen.getByTestId('empty-feed-thin_supply')).toBeTruthy();
    wrap(<MasonryGrid items={[]} status="empty" listLabel="Ideas" width={390} />);
    expect(screen.getByTestId('empty-feed-empty')).toBeTruthy();
  });

  it('offline with more to load: the inline row, and no next-page request', () => {
    const onEndReached = jest.fn();
    wrap(
      <MasonryGrid
        items={make(6)}
        status="loaded"
        listLabel="Ideas"
        width={390}
        offline
        onEndReached={onEndReached}
      />,
    );
    expect(screen.getByText("You're offline. Connect to see more.")).toBeTruthy();
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    expect(onEndReached).not.toHaveBeenCalled();
  });

  it('asks for the next page only while loaded', () => {
    const onEndReached = jest.fn();
    const { rerender } = wrap(
      <MasonryGrid
        items={make(6)}
        status="loaded"
        listLabel="Ideas"
        width={390}
        onEndReached={onEndReached}
      />,
    );
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    expect(onEndReached).toHaveBeenCalledTimes(1);
    rerender(
      <MasonryGrid
        items={make(6)}
        status="end"
        listLabel="Ideas"
        width={390}
        onEndReached={onEndReached}
      />,
    );
    fireEvent(screen.getByLabelText('Ideas'), 'endReached');
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it('prefetches two screens ahead', () => {
    wrap(<MasonryGrid items={make(6)} status="loaded" listLabel="Ideas" width={390} />);
    expect(screen.getByLabelText('Ideas').props.onEndReachedThreshold).toBe(2);
  });
});

describe('MasonryGrid nested (inside a screen that already scrolls)', () => {
  it('draws the same columns inline, with no windowed list', () => {
    wrap(<MasonryGrid nested items={make(10)} status="loaded" listLabel="Ideas" width={390} />);
    expect(screen.getAllByTestId('masonry-column')).toHaveLength(2);
    for (let i = 0; i < 10; i += 1) expect(screen.getAllByText(`tile ${i}`)).toHaveLength(1);
    expect(screen.getByLabelText('Ideas').props.onEndReachedThreshold).toBeUndefined();
  });
});

describe('MasonryGrid pull to refresh (G-08 gap)', () => {
  it('has a refresh control only when the screen passes onRefresh, and calls it', () => {
    const onRefresh = jest.fn();
    wrap(
      <MasonryGrid
        items={make(4)}
        status="loaded"
        listLabel="Ideas"
        width={390}
        onRefresh={onRefresh}
      />,
    );
    const list = screen.getByLabelText('Ideas');
    expect(list.props.onRefresh).toBeDefined();
    const refresh = list.props.onRefresh as () => void;
    act(() => {
      refresh();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('has none without onRefresh', () => {
    wrap(<MasonryGrid items={make(4)} status="loaded" listLabel="Plain" width={390} />);
    expect(screen.getByLabelText('Plain').props.onRefresh).toBeUndefined();
  });
});
