import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Image, KeyboardAvoidingView, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { color, size, space } from '@/theme';
import { STATUS } from './Display';
import {
  gridColumns,
  ImageGrid,
  TILE_FOR_STAGE,
  UploadTile,
  type GridPhoto,
  type TilePhase,
} from './ImageGrid';
import { ImageViewer, VIEWER_FAILED, type ViewerImage } from './ImageViewer';
import { BottomSheet, Dialog } from './Overlays';
import {
  cardMeta,
  HELD_LINE,
  ownerCardStatus,
  PortfolioCard,
  PublicPortfolioCard,
  REMOVED_LINE,
  type OwnerCardStatus,
} from './PortfolioCard';
import { UploadRow, type UploadRowState } from './UploadRow';

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const URI = 'file:///photo.jpg';
const TITLE = 'Living room, DLF Phase 3';

/** Walks up from a node to the nearest host view whose style matches. */
function ancestor(
  node: ReturnType<typeof screen.getByText>,
  test: (s: Record<string, unknown>) => boolean,
) {
  let n: typeof node | null = node;
  while (n && !test(flat(n.props.style) ?? {})) n = n.parent;
  return n;
}

const expectTarget = (name: string) => {
  const s = flat(screen.getByRole('button', { name }).props.style);
  expect(s.width).toBeGreaterThanOrEqual(size.target);
  expect(s.height).toBeGreaterThanOrEqual(size.target);
};

describe('UploadTile (media-upload in-tile form, 11 states)', () => {
  const tile = (phase: TilePhase, extra: Partial<GridPhoto> = {}, handlers = {}) =>
    render(
      <UploadTile
        photo={{ key: 'k3', phase, uri: URI, ...extra }}
        position={3}
        total={5}
        title={TITLE}
        {...handlers}
      />,
    );

  it.each([
    ['queued', 'Queued', 'Photo 3 of 5, queued', ['Cancel, photo 3']],
    ['preparing', 'Preparing', 'Photo 3 of 5, preparing', ['Cancel, photo 3']],
    ['checking', 'Checking photo', 'Photo 3 of 5, checking photo', []],
    [
      'failed',
      'Upload failed',
      'Photo 3 of 5, upload failed',
      ['Try again, photo 3', 'Remove photo 3'],
    ],
    [
      'stopped',
      'Upload stopped',
      'Photo 3 of 5, upload stopped',
      ['Try again, photo 3', 'Remove photo 3'],
    ],
    [
      'too_large',
      'This file is larger than 15 MB.',
      'Photo 3 of 5, too large. This file is larger than 15 MB.',
      ['Remove photo 3'],
    ],
    [
      'wrong_type',
      "This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo.",
      "Photo 3 of 5, wrong type. This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo.",
      ['Remove photo 3'],
    ],
    ['held', 'Held for review', 'Photo 3 of 5, held for review', []],
    ['removed', 'Removed by Tatva', 'Photo 3 of 5, removed by Tatva', ['Remove photo 3']],
  ] as const)('%s: strip words, name, live region and actions', (phase, line, name, actions) => {
    const onCancel = jest.fn();
    const onRetry = jest.fn();
    const onRemove = jest.fn();
    tile(phase, {}, { onCancel, onRetry, onRemove });
    expect(screen.getByText(line)).toBeTruthy();
    const named = screen.getByLabelText(name);
    expect(named.props.accessibilityLiveRegion).toBe('polite');
    // The status sits on a raised white strip at the tile foot, never on the photo (A11Y-06).
    const strip = ancestor(
      screen.getByText(line),
      (s) => s.backgroundColor === color.surfaceRaised,
    );
    expect(strip).toBeTruthy();
    expect(flat(strip!.props.style)).toMatchObject({ position: 'absolute', bottom: 0 });
    expect(flat(screen.getByText(line).props.style).color).toBe(color.textPrimary);
    const buttons = screen
      .queryAllByRole('button')
      .map((b) => b.props.accessibilityLabel as string);
    expect(buttons).toEqual(actions);
    for (const a of actions) {
      expectTarget(a);
      fireEvent.press(screen.getByRole('button', { name: a }));
    }
    if (actions.some((a) => a.startsWith('Cancel'))) expect(onCancel).toHaveBeenCalledWith('k3');
    if (actions.some((a) => a.startsWith('Try again'))) expect(onRetry).toHaveBeenCalledWith('k3');
    if (actions.some((a) => a.startsWith('Remove'))) expect(onRemove).toHaveBeenCalledWith('k3');
  });

  it('uploading: percent in the strip and the name, a determinate bar, Cancel', () => {
    tile('uploading', { progress: 0.68 }, { onCancel: jest.fn() });
    expect(screen.getByText('Uploading 68%')).toBeTruthy();
    expect(screen.getByTestId('tile-progress').props.style).toEqual(
      expect.arrayContaining([expect.objectContaining({ width: '68%' })]),
    );
    expect(screen.getByLabelText('Photo 3 of 5, uploading, 68 percent')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel, photo 3' })).toBeTruthy();
  });

  it('slow connection: the caption on that tile and in its name', () => {
    tile('uploading', { progress: 0.12, slow: true });
    expect(screen.getByText('Slow connection. Still uploading.')).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Photo 3 of 5, uploading, 12 percent. Slow connection. Still uploading.',
      ),
    ).toBeTruthy();
  });

  it('actions are 8 apart in the corner', () => {
    tile('failed', {}, { onRetry: jest.fn(), onRemove: jest.fn() });
    const row = ancestor(
      screen.getByRole('button', { name: 'Try again, photo 3' }),
      (st) => st.gap !== undefined,
    )!;
    expect(flat(row.props.style)).toMatchObject({
      position: 'absolute',
      top: 0,
      right: 0,
      gap: space[8],
    });
  });

  it('a photo never sent or gone has no thumbnail, even with a link', () => {
    for (const phase of ['too_large', 'wrong_type', 'removed'] as const) {
      const { unmount } = tile(phase);
      expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
      unmount();
    }
  });

  it('checking without an owner link draws the no-thumbnail form', () => {
    tile('checking', { uri: null });
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
    expect(screen.getByText('Checking photo')).toBeTruthy();
  });

  it('held: the owner thumbnail dimmed, no action', () => {
    tile('held');
    expect(flat(screen.UNSAFE_getByType(Image).props.style).opacity).toBe(0.45);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('a thumbnail that fails falls back to the ground', () => {
    tile('checking');
    fireEvent(screen.UNSAFE_getByType(Image), 'error');
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
  });

  it('ready: no strip, Cover tag, project alt, More options as a separate 44 target', () => {
    const onMore = jest.fn();
    tile('ready', { cover: true }, { onMore });
    expect(screen.getByLabelText(`${TITLE}, photo 3 of 5, cover`)).toBeTruthy();
    expect(screen.getByText('Cover')).toBeTruthy();
    expect(screen.queryByText('Ready')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'More options for photo 3' }));
    expect(onMore).toHaveBeenCalledWith('k3');
    expectTarget('More options for photo 3');
  });

  it('ready: the caption names the photo; without onMore there is no button', () => {
    tile('ready', { caption: 'Island with a breakfast ledge' });
    expect(screen.getByLabelText('Island with a breakfast ledge')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('crop is applied at display time from the rectangle', () => {
    tile('ready', { crop: { x: 0.25, y: 0, w: 0.5, h: 1, aspect: '1:1' } });
    const img = screen.getByTestId('cropped-image');
    expect(flat(img.props.style)).toMatchObject({
      width: '200%',
      height: '100%',
      left: '-50%',
      top: '0%',
    });
  });
});

describe('server stage to tile', () => {
  it('maps every stage; waiting for review draws as checking; blocked has no tile', () => {
    expect(TILE_FOR_STAGE).toEqual({
      checking: 'checking',
      waiting_for_review: 'checking',
      held: 'held',
      removed: 'removed',
      blocked: null,
      ready: 'ready',
    });
  });

  it('columns: 2 under 768, 3 from 768, 4 from 1024', () => {
    expect([360, 767, 768, 1023, 1024, 1366].map(gridColumns)).toEqual([2, 2, 3, 3, 4, 4]);
  });
});

describe('ImageGrid', () => {
  const photos: GridPhoto[] = [
    { key: 'a', phase: 'ready', uri: URI, cover: true },
    { key: 'b', phase: 'uploading', uri: URI, progress: 0.68 },
  ];

  it('edit: Add tile first, tiles in order, dashed placeholders up to the target', () => {
    const onAdd = jest.fn();
    render(
      <ImageGrid
        title={TITLE}
        photos={photos.slice(0, 1)}
        add={{ onPress: onAdd }}
        placeholders={3}
        columns={2}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Add photos' }));
    expect(onAdd).toHaveBeenCalled();
    expect(screen.getByText('Photo 2')).toBeTruthy();
    expect(screen.getByText('Photo 3')).toBeTruthy();
    expect(screen.queryByText('Photo 1')).toBeNull();
    // Add, photo, two placeholders: two rows of two.
    expect(screen.getAllByTestId('grid-row')).toHaveLength(2);
  });

  it('edit: names carry position and total; three columns pad the last row', () => {
    render(<ImageGrid title={TITLE} photos={photos} columns={3} />);
    expect(screen.getByLabelText(`${TITLE}, photo 1 of 2, cover`)).toBeTruthy();
    expect(screen.getByLabelText('Photo 2 of 2, uploading, 68 percent')).toBeTruthy();
    const row = screen.getByTestId('grid-row');
    expect(row.children).toHaveLength(3);
    expect(flat(row.props.style).gap).toBe(space[8]);
  });

  it('edit: a disabled Add tile says why on the line above the grid', () => {
    const onAdd = jest.fn();
    render(
      <ImageGrid
        title={TITLE}
        photos={photos}
        add={{ onPress: onAdd, disabled: true, reason: 'Connect to the internet to upload.' }}
      />,
    );
    const add = screen.getByRole('button', { name: 'Add photos' });
    expect(add.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(add);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('Connect to the internet to upload.')).toBeTruthy();
  });

  it('tiles are square with radius 12', () => {
    render(<ImageGrid title={TITLE} photos={photos} add={{ onPress: jest.fn() }} />);
    const s = flat(screen.getByRole('button', { name: 'Add photos' }).props.style);
    expect(s).toMatchObject({ aspectRatio: 1, borderRadius: 12 });
  });

  it('loading: skeleton tiles, busy', () => {
    render(<ImageGrid title={TITLE} photos={[]} loading />);
    expect(screen.getByLabelText('Loading photos').props.accessibilityState).toMatchObject({
      busy: true,
    });
  });

  it('view: tiles are buttons that open the viewer; closing returns focus to the tile', () => {
    jest.useFakeTimers();
    const focus = jest
      .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
      .mockImplementation(() => undefined);
    wrap(
      <ImageGrid
        mode="view"
        title={TITLE}
        photos={[
          { key: 'a', phase: 'ready', uri: URI },
          { key: 'b', phase: 'ready', uri: URI, caption: 'Teak panelling' },
          { key: 'c', phase: 'ready', uri: URI },
        ]}
      />,
    );
    expect(screen.getByRole('button', { name: `${TITLE}, photo 1 of 3` })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Teak panelling' }));
    expect(screen.getByText('2 of 3')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('2 of 3')).toBeNull();
    act(() => jest.runAllTimers());
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    focus.mockRestore();
    jest.useRealTimers();
  });
});

describe('ImageViewer', () => {
  const images: ViewerImage[] = [
    { key: 'a', uri: URI, alt: `${TITLE}, photo 1 of 3` },
    {
      key: 'b',
      uri: URI,
      alt: `${TITLE}, photo 2 of 3`,
      caption:
        'Living room, DLF Phase 2. Teak panelling with a recessed niche; the sofa faces the evening view.',
    },
    { key: 'c', uri: URI, alt: `${TITLE}, photo 3 of 3` },
  ];

  it('counter, Previous and Next as 44 buttons, hidden at the ends', () => {
    wrap(<ImageViewer visible images={images} index={0} onClose={jest.fn()} />);
    expect(screen.getByText('1 of 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Previous photo' })).toBeNull();
    expectTarget('Next photo');
    expectTarget('Close');
    fireEvent.press(screen.getByRole('button', { name: 'Next photo' }));
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Previous photo' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Next photo' }));
    expect(screen.getByText('3 of 3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
  });

  it('the caption is never truncated; the photo is contained', () => {
    wrap(<ImageViewer visible images={images} index={1} onClose={jest.fn()} />);
    const caption = screen.getByText(images[1]!.caption!);
    expect(caption.props.numberOfLines).toBeUndefined();
    expect(screen.getByLabelText(`${TITLE}, photo 2 of 3`).props.resizeMode).toBe('contain');
  });

  it('a single photo has no counter and no Previous or Next', () => {
    wrap(<ImageViewer visible images={images.slice(0, 1)} index={0} onClose={jest.fn()} />);
    expect(screen.queryByText('1 of 1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next photo' })).toBeNull();
  });

  it('failed: the message and Try again, which loads the photo again', () => {
    wrap(<ImageViewer visible images={images.slice(0, 1)} index={0} onClose={jest.fn()} />);
    fireEvent(screen.getByLabelText(`${TITLE}, photo 1 of 3`), 'error');
    expect(screen.getByText(VIEWER_FAILED)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.queryByText(VIEWER_FAILED)).toBeNull();
    expect(screen.getByLabelText(`${TITLE}, photo 1 of 3`)).toBeTruthy();
  });

  it('Close calls onClose; no Report image for the owner', () => {
    const onClose = jest.fn();
    wrap(<ImageViewer visible images={images} index={2} onClose={onClose} />);
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByText('Report image')).toBeNull();
  });
});

describe('PortfolioCard, owner variant', () => {
  const base = {
    title: 'Modular kitchen, Sector 56',
    meta: cardMeta('Kitchen', 'Sector 56', 2026),
    photoCount: 8,
    coverUri: URI,
    onPress: jest.fn(),
    onMore: jest.fn(),
  };

  it.each([
    ['draft', 'Draft'],
    ['published', 'Published'],
    ['published_not_public', 'Published (not public yet)'],
    ['hidden', 'Hidden'],
    ['held_for_review', 'Held for review'],
    ['removed', 'Removed'],
  ] as const)('%s: one pill, one card control, a separate More actions button', (status, label) => {
    const onPress = jest.fn();
    const onMore = jest.fn();
    render(<PortfolioCard {...base} status={status} onPress={onPress} onMore={onMore} />);
    expect(screen.getByText(label)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: `${base.title}, ${label}, 8 photos` }));
    expect(onPress).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: `More actions for ${base.title}` }));
    expect(onMore).toHaveBeenCalled();
    expectTarget(`More actions for ${base.title}`);
    expect(screen.getByText('Kitchen · Sector 56 · 2026')).toBeTruthy();
  });

  it('held: neutral cover mark instead of the photo, and the held line', () => {
    render(<PortfolioCard {...base} status="held_for_review" />);
    expect(screen.getByText('Photo held for review')).toBeTruthy();
    expect(screen.getByText(HELD_LINE)).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
  });

  it('removed: the line without a reason clause and Contact support', () => {
    const onContactSupport = jest.fn();
    render(<PortfolioCard {...base} status="removed" onContactSupport={onContactSupport} />);
    expect(screen.getByText(REMOVED_LINE)).toBeTruthy();
    fireEvent.press(screen.getByRole('link', { name: 'Contact support' }));
    expect(onContactSupport).toHaveBeenCalled();
  });

  it('no photo: "No photos yet" on the subtle ground, "0 photos"', () => {
    render(<PortfolioCard {...base} status="draft" photoCount={0} coverUri={null} />);
    expect(screen.getByText('No photos yet')).toBeTruthy();
    expect(screen.getByText('0 photos')).toBeTruthy();
    const ground = ancestor(screen.getByText('No photos yet'), (s) => s.aspectRatio === 4 / 3);
    expect(flat(ground!.props.style).backgroundColor).toBe(color.bgSubtle);
  });

  it('the caption adds what is held or being checked; the pill does not change', () => {
    render(<PortfolioCard {...base} status="published" extra="1 photo held for review" />);
    expect(screen.getByText('8 photos · 1 photo held for review')).toBeTruthy();
    expect(screen.getByText('Published')).toBeTruthy();
  });

  it('a disabled overflow (publishing paused) cannot be pressed', () => {
    const onMore = jest.fn();
    render(<PortfolioCard {...base} status="draft" onMore={onMore} moreDisabled />);
    fireEvent.press(screen.getByRole('button', { name: `More actions for ${base.title}` }));
    expect(onMore).not.toHaveBeenCalled();
  });

  it('status from the owner list item', () => {
    const p = (
      o: Partial<{
        status: 'draft' | 'published' | 'hidden' | 'held_for_review';
        moderation_hidden: boolean;
        public: boolean;
      }>,
    ) => ownerCardStatus({ status: 'published', moderation_hidden: false, public: true, ...o });
    const cases: [ReturnType<typeof p>, OwnerCardStatus][] = [
      [p({}), 'published'],
      [p({ public: false }), 'published_not_public'],
      [p({ status: 'hidden', moderation_hidden: true, public: false }), 'removed'],
      [p({ status: 'held_for_review', public: false }), 'held_for_review'],
      [p({ status: 'draft', public: false }), 'draft'],
      [p({ status: 'hidden', public: false }), 'hidden'],
    ];
    for (const [got, want] of cases) expect(got).toBe(want);
    expect(cardMeta(null, 'DLF Phase 3', 2026)).toBe('DLF Phase 3 · 2026');
  });
});

describe('PortfolioCard, public variant', () => {
  it('cover, title, meta and count; no pill and no overflow', () => {
    const onPress = jest.fn();
    render(
      <PublicPortfolioCard
        title="Kitchen and dining, Sector 56"
        meta="Kitchen · Sector 56 · 2026"
        photoCount={1}
        coverUri={URI}
        onPress={onPress}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Kitchen and dining, Sector 56, 1 photo' }));
    expect(onPress).toHaveBeenCalled();
    expect(screen.queryByText('Published')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(1);
  });

  it('image failed: the subtle ground with the image icon', () => {
    render(
      <PublicPortfolioCard
        title="Living room"
        meta="Golf Course Road"
        photoCount={6}
        coverUri={URI}
      />,
    );
    fireEvent(screen.UNSAFE_getByType(Image), 'error');
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
  });
});

describe('UploadRow parity: stopped and removed', () => {
  const base = { progress: 0, fileId: null, previewUri: URI, message: null, size: 2_516_582 };
  it('stopped: "Upload stopped" with Try again and Remove', () => {
    const onRetry = jest.fn();
    const onRemove = jest.fn();
    const state: UploadRowState = { ...base, phase: 'stopped' };
    render(
      <UploadRow
        state={state}
        label="Photo 3"
        onCancel={jest.fn()}
        onRetry={onRetry}
        onRemove={onRemove}
      />,
    );
    expect(screen.getByText('2.4 MB · Upload stopped')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    expect(onRetry).toHaveBeenCalled();
    expect(onRemove).toHaveBeenCalled();
  });

  it('removed: "Removed by Tatva", no thumbnail, Remove', () => {
    const onRemove = jest.fn();
    const state: UploadRowState = { ...base, phase: 'removed' };
    render(
      <UploadRow
        state={state}
        label="Photo 3"
        onCancel={jest.fn()}
        onRetry={jest.fn()}
        onRemove={onRemove}
      />,
    );
    expect(screen.getByText('Removed by Tatva')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
    fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalled();
  });
});

describe('Dialog third action and the new pill', () => {
  it('main, second, then a tertiary way out', () => {
    const onConfirm = jest.fn();
    const onSecondary = jest.fn();
    const onCancel = jest.fn();
    render(
      <Dialog
        visible
        title="This is the last photo homeowners can see"
        body="Hide the project or save it as a draft to remove it."
        confirmLabel="Hide project"
        secondary={{ label: 'Save as draft', onPress: onSecondary }}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string)).toEqual([
      'Hide project',
      'Save as draft',
      'Cancel',
    ]);
    fireEvent.press(screen.getByRole('button', { name: 'Save as draft' }));
    expect(onSecondary).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('portfolio.published_not_public: success tone, "Published (not public yet)"', () => {
    expect(STATUS['portfolio.published_not_public']).toMatchObject({
      tone: 'success',
      label: 'Published (not public yet)',
    });
  });
});

describe('P-14 kit additions (phase 1.7)', () => {
  it('Dialog with one action: the reasons and "Close" only; Android back closes', () => {
    const onConfirm = jest.fn();
    render(
      <Dialog
        visible
        title="This project can't be published yet"
        body="Fix these and publish again."
        confirmLabel="Close"
        hideCancel
        onConfirm={onConfirm}
        onCancel={jest.fn()}
      />,
    );
    expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel as string)).toEqual([
      'Close',
    ]);
    fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(onConfirm).toHaveBeenCalled();
  });

  it('ImageGrid morePhases: a photo still checking or held carries More options in Arrange', () => {
    const onMore = jest.fn();
    render(
      <ImageGrid
        title="Kitchen"
        photos={[
          { key: 'a', phase: 'checking', uri: 'https://x.test/a' },
          { key: 'b', phase: 'held', uri: 'https://x.test/b' },
          { key: 'c', phase: 'removed' },
        ]}
        morePhases={['ready', 'checking', 'held']}
        onMore={onMore}
        onRemove={jest.fn()}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'More options for photo 1' }));
    expect(onMore).toHaveBeenCalledWith('a');
    expect(screen.getByRole('button', { name: 'More options for photo 2' })).toBeTruthy();
    // A removed photo keeps its Remove action and gets no More options.
    expect(screen.queryByRole('button', { name: 'More options for photo 3' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove photo 3' })).toBeTruthy();
  });

  it('ImageGrid default: More options only on a ready photo', () => {
    render(
      <ImageGrid
        title="Kitchen"
        photos={[{ key: 'a', phase: 'checking', uri: 'https://x.test/a' }]}
        onMore={jest.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'More options for photo 1' })).toBeNull();
  });
});

describe('Phase 1.8 simulator fixes', () => {
  it('BottomSheet rides above the keyboard on iOS (P-13 name sheet, D-P6-115)', () => {
    wrap(
      <BottomSheet visible title="Name your project" onClose={jest.fn()}>
        <></>
      </BottomSheet>,
    );
    expect(screen.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBe('padding');
  });
});
