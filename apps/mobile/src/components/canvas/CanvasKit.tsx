import { useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { size, space } from '@/theme';
import roleHomeowner from '../../../assets/role-homeowner.jpg';
import roleProfessional from '../../../assets/role-professional.jpg';
import { Button } from '../Button';
import { Stack } from '../Layout';
import { Text } from '../Text';
import { BoardCard } from './BoardCard';
import { BoardMessageCard } from './BoardMessageCard';
import { EmptyFeed } from './EmptyFeed';
import { FilterChips } from './FilterChips';
import { IdeaTile } from './IdeaTile';
import { MasonryGrid, type MasonryItem } from './MasonryGrid';
import { NoteCard } from './NoteCard';
import { PaletteStrip } from './PaletteStrip';
import { SaveSheet, type BoardOption, type SaveSheetResult } from './SaveSheet';
import { SwatchChip } from './SwatchChip';

/**
 * Which unsigned design resolutions each kit piece depends on (OD-13). R1 to R12 are the twelve
 * conflicts in `21/03` §7 in order; R13 to R23 are QA-06, QA-07, QA-15, QA-17, QA-24, QA-32 and
 * questions 20, 21, 22, 23, 37. Every row is PROPOSED until the design owner signs
 * `DESIGN/01-DESIGN-PROMPTS/71-AMENDMENT-A-DESIGN-RESOLUTIONS.md`; the gallery prints the row
 * numbers next to the pieces that encode them.
 */
export const OD13_MARKERS = {
  masonryGrid: ['R8', 'R12', 'R23'],
  ideaTile: ['R1', 'R6', 'R7', 'R12', 'R14', 'R19'],
  emptyFeed: ['R23'],
  saveSheet: ['R2', 'R17', 'R20'],
  boardCard: ['R3'],
  paletteStrip: [],
  noteCard: ['R22'],
  swatchChip: [],
  filterChips: ['R23'],
  boardMessageCard: [],
} as const satisfies Record<string, readonly string[]>;

const PHOTO_A = Image.resolveAssetSource(roleProfessional).uri;
const PHOTO_B = Image.resolveAssetSource(roleHomeowner).uri;

const IDEAS = [
  { id: 'a', room: 'Bedroom', pro: 'Kavya R.', w: 900, h: 1200, uri: PHOTO_A },
  { id: 'b', room: 'Kitchen', pro: 'Arjun M.', w: 1600, h: 1200, uri: PHOTO_B },
  { id: 'c', room: 'Living', pro: 'Neha B.', w: 1200, h: 1200, uri: PHOTO_A },
  { id: 'd', room: 'Pooja', pro: 'Kavya R.', w: 900, h: 1600, uri: PHOTO_B },
  { id: 'e', room: 'Balcony', pro: 'Arjun M.', w: 1500, h: 1200, uri: PHOTO_A },
  { id: 'f', room: 'Dining', pro: 'Neha B.', w: 1200, h: 1500, uri: PHOTO_B },
];

const BOARDS: BoardOption[] = [
  { id: 'b1', name: 'Our bedroom', itemCount: 9, roomLabel: 'Bedroom', cover: { uri: PHOTO_A } },
  { id: 'b2', name: 'Kitchen', itemCount: 12, roomLabel: 'Kitchen', thumbs: [PHOTO_A, PHOTO_B] },
];
const ROOMS = [
  'Bedroom',
  'Living room',
  'Kitchen',
  'Bathroom',
  'Dining',
  'Balcony',
  'Pooja room',
].map((label) => ({ value: label.toLowerCase().replace(' ', '_'), label }));

/** Sample user colours: swatch fills are data, the one place a non-token colour may appear. */
const SAMPLE_COLOURS = [
  { hex: '#EFE6D6', name: 'Warm ivory' }, // token-lint-ignore: sample user colour
  { hex: '#7D5D2E', name: 'Bronze' }, // token-lint-ignore: sample user colour
  { hex: '#1E1D1A', name: 'Charcoal' }, // token-lint-ignore: sample user colour
  { hex: '#6F7358', name: 'Olive grey' }, // token-lint-ignore: sample user colour
  { hex: '#F9F6EE', name: 'Pale ivory' }, // token-lint-ignore: sample user colour
  { hex: '#EAE4D8', name: 'Limewash sand' }, // token-lint-ignore: sample user colour
] as const;
const PALETTE = SAMPLE_COLOURS.map((c, i) => ({ hex: c.hex, weight: 1 / (i + 1) }));
const [IVORY, BRONZE, , , PALE, SAND] = SAMPLE_COLOURS;

const CHIPS = [
  { id: 'all', label: 'All', count: 9 },
  { id: 'ideas', label: 'Ideas', count: 2 },
  { id: 'products', label: 'Products', count: 2 },
  { id: 'notes', label: 'Notes', count: 1 },
];
const ROOM_CHIPS = ['All', 'Living', 'Bedroom', 'Kitchen', 'Dining'].map((l) => ({
  id: l.toLowerCase(),
  label: l,
}));
const STYLE_CHIPS = ['Warm modern', 'Japandi', 'Contemporary', 'Modern Indian', 'Minimal'].map(
  (l) => ({
    id: l.toLowerCase().replace(' ', '-'),
    label: l,
  }),
);

type SheetKey =
  'choosing' | 'saved' | 'duplicate' | 'error' | 'gone' | 'first' | 'guest' | 'offline' | 'limit';

const SHEETS: { key: SheetKey; label: string }[] = [
  { key: 'choosing', label: 'Suggested board' },
  { key: 'saved', label: 'Saved, with Change and Undo' },
  { key: 'duplicate', label: 'Already on this board' },
  { key: 'error', label: 'Save failed' },
  { key: 'gone', label: 'Idea no longer available' },
  { key: 'first', label: 'First board' },
  { key: 'guest', label: 'Guest' },
  { key: 'offline', label: 'Offline' },
  { key: 'limit', label: 'Board limit' },
];

/** Marks the pieces whose look depends on an unsigned resolution. */
function Pending({ rows }: { rows: readonly string[] }) {
  if (rows.length === 0) return null;
  return (
    <Text
      variant="caption"
      tone="tertiary"
      testID="kit-pending"
      accessibilityLabel={`Pending OD-13 ${rows.join(', ')}`}
    >
      {`Pending OD-13: ${rows.join(', ')}`}
    </Text>
  );
}

function Head({ title, rows }: { title: string; rows: readonly string[] }) {
  return (
    <View style={styles.head}>
      <Text variant="title3" accessibilityRole="header" testID="kit-head">
        {title}
      </Text>
      <Pending rows={rows} />
    </View>
  );
}

/**
 * The Canvas and boards kit in the gallery (`app/dev/kit.tsx`), every state of every component,
 * for the founder's TestFlight check of MB-1 (the kit is reviewed in MB-3's build through the
 * `/dev/kit` route). No network, no routes: plain props.
 */
export function CanvasKit({ toast }: { toast: (text: string) => void }) {
  const { width } = useWindowDimensions();
  const [saved, setSaved] = useState<Record<string, boolean>>({ c: true });
  const [chips, setChips] = useState<string[]>(['all']);
  const [styles2, setStyles2] = useState<string[]>(['japandi', 'minimal']);
  const [sheet, setSheet] = useState<SheetKey | null>(null);
  const [swatch, setSwatch] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('Ask Kavya about the false ceiling.');

  const items: MasonryItem[] = IDEAS.map((i) => ({
    id: i.id,
    aspect: i.w / i.h,
    render: ({ width: w }) => (
      <IdeaTile
        image={{ uri: i.uri, width: i.w, height: i.h }}
        room={i.room}
        professional={i.pro}
        width={w}
        saved={!!saved[i.id]}
        onPress={() => toast(`Open ${i.room}`)}
        onSave={() => setSaved((s) => ({ ...s, [i.id]: !s[i.id] }))}
      />
    ),
  }));
  const tileWidth = Math.min(width - space[16] * 2, size.sheetMax / 3);

  return (
    <Stack gap={24}>
      <Head title="MasonryGrid" rows={OD13_MARKERS.masonryGrid} />
      <MasonryGrid nested items={items} status="loaded" listLabel="Ideas for the kit" />
      <Text variant="caption" tone="tertiary">
        First load (skeleton after 300 ms), end of feed, error, offline.
      </Text>
      <MasonryGrid
        nested
        items={[]}
        status="loading"
        listLabel="Loading ideas"
        placeholderCount={4}
      />
      <MasonryGrid
        nested
        items={items.slice(0, 2)}
        status="end"
        listLabel="Ideas"
        endRoom="Bedroom"
        filtered
        browseLabel="Browse professionals for bedrooms"
      />
      <MasonryGrid
        nested
        items={items.slice(0, 2)}
        status="error"
        listLabel="Ideas"
        onRetry={() => toast('Retry')}
      />
      <MasonryGrid nested items={items.slice(0, 2)} status="loaded" offline listLabel="Ideas" />

      <Head title="IdeaTile" rows={OD13_MARKERS.ideaTile} />
      <View style={styles.row}>
        <IdeaTile
          image={{ uri: PHOTO_A, width: 900, height: 1200 }}
          room="Bedroom"
          professional="Kavya R."
          width={tileWidth}
          onPress={() => toast('Open')}
          onSave={() => toast('Save')}
        />
        <IdeaTile
          image={{ uri: PHOTO_B, width: 1200, height: 900 }}
          room="Kitchen"
          professional="Arjun M."
          width={tileWidth}
          saved
          onPress={() => toast('Open')}
          onSave={() => toast('Change board')}
        />
      </View>
      <View style={styles.row}>
        <IdeaTile
          image={{ uri: 'file:///missing.jpg', width: 1200, height: 1200 }}
          room="Living"
          professional="Neha B."
          width={tileWidth}
          onPress={() => toast('Open')}
          onSave={() => toast('Save')}
        />
        <IdeaTile
          image={{ uri: PHOTO_A, width: 1200, height: 1200 }}
          room="Tatva AI concept (kit asset)"
          professional="Made with Tatva AI"
          width={tileWidth}
          aiTag
          saving
          onPress={() => toast('Open')}
          onSave={() => toast('Save')}
        />
      </View>

      <Head title="EmptyFeed" rows={OD13_MARKERS.emptyFeed} />
      <EmptyFeed variant="empty" onAction={() => undefined} onSecondaryAction={() => undefined} />
      <EmptyFeed
        variant="empty"
        reason="no_boards"
        onAction={() => undefined}
        onSecondaryAction={() => undefined}
      />
      <EmptyFeed variant="empty" reason="guest_boards" onAction={() => undefined} />
      <EmptyFeed
        variant="empty"
        reason="empty_board"
        onAction={() => undefined}
        onSecondaryAction={() => undefined}
      />
      <EmptyFeed variant="end" onAction={() => undefined} />
      <EmptyFeed variant="thin_supply" onAction={() => undefined} />
      <EmptyFeed variant="error" onAction={() => toast('Retry')} />
      <EmptyFeed variant="offline" />

      <Head title="FilterChips" rows={OD13_MARKERS.filterChips} />
      <FilterChips
        chips={ROOM_CHIPS}
        selected={chips}
        variant="room"
        onToggle={(id) => setChips([id])}
      />
      <FilterChips
        chips={STYLE_CHIPS}
        selected={styles2}
        variant="style"
        maxSelected={2}
        onToggle={(id) =>
          setStyles2((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
        }
      />
      <FilterChips
        chips={[...CHIPS, { id: 'zero', label: 'Swatches', count: 0 }]}
        selected={['all']}
        variant="board_type"
        hideZero
        onToggle={() => undefined}
      />
      <FilterChips
        chips={ROOM_CHIPS.slice(0, 3)}
        selected={[]}
        variant="search"
        onToggle={() => undefined}
      />

      <Head title="SaveSheet" rows={OD13_MARKERS.saveSheet} />
      <View style={styles.wrap}>
        {SHEETS.map((s) => (
          <Button
            key={s.key}
            label={s.label}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => setSheet(s.key)}
          />
        ))}
      </View>
      <SaveSheet
        visible={sheet !== null}
        onClose={() => setSheet(null)}
        guest={sheet === 'guest'}
        offline={sheet === 'offline'}
        boards={sheet === 'first' ? [] : BOARDS}
        suggestedBoard={sheet === 'first' ? null : BOARDS[0]!}
        result={
          (
            { saved: 'saved', duplicate: 'duplicate', error: 'error', gone: 'gone' } as Record<
              string,
              SaveSheetResult
            >
          )[sheet ?? ''] ?? null
        }
        roomOptions={ROOMS}
        defaultRoom={ROOMS[0]}
        boardLimitReached={sheet === 'limit' ? 12 : undefined}
        saveKey={sheet ?? ''}
        onSave={(id) => toast(`Saved to ${id}`)}
        onCreateBoard={(n) => toast(`Create ${n}`)}
        onUndo={() => toast('Undo')}
        onRetry={() => toast('Retry')}
        onSignIn={() => toast('Sign in')}
        onOpenBoards={() => toast('Open boards')}
      />

      <Head title="BoardCard" rows={OD13_MARKERS.boardCard} />
      <View style={styles.row}>
        <View style={styles.half}>
          <BoardCard
            name="Living room, Sector 56"
            itemCount={9}
            roomLabel="Living room"
            cover={{ uri: PHOTO_A }}
            shared
            onPress={() => toast('Open')}
          />
        </View>
        <View style={styles.half}>
          <BoardCard
            name="Warm minimal concept"
            itemCount={6}
            roomLabel="Living room"
            cover={{ uri: PHOTO_B }}
            madeWithAi
            onPress={() => toast('Open')}
          />
        </View>
      </View>
      <View style={styles.row}>
        <View style={styles.half}>
          <BoardCard
            name="Kitchen"
            itemCount={12}
            roomLabel="Kitchen"
            thumbs={[PHOTO_A, PHOTO_B, PHOTO_B, PHOTO_A]}
            onPress={() => toast('Open')}
          />
        </View>
        <View style={styles.half}>
          <BoardCard
            name="Parents' flat, Sushant Lok"
            itemCount={3}
            roomLabel="Whole home"
            onPress={() => toast('Open')}
          />
        </View>
      </View>
      <View style={styles.row}>
        <View style={styles.half}>
          <BoardCard
            name="Balcony"
            itemCount={0}
            roomLabel="Balcony"
            onPress={() => toast('Open')}
          />
        </View>
        <View style={styles.half}>
          <BoardCard
            name="Study"
            itemCount={4}
            roomLabel="Study"
            unavailableOffline
            onPress={() => toast('Open')}
          />
        </View>
      </View>
      <BoardCard
        variant="row"
        name="Our bedroom"
        itemCount={9}
        cover={{ uri: PHOTO_A }}
        selected
        onPress={() => toast('Pick')}
      />
      <BoardCard
        variant="row"
        name="Kitchen"
        itemCount={12}
        thumbs={[PHOTO_A, PHOTO_B]}
        saved
        onPress={() => toast('Pick')}
      />
      <BoardCard
        variant="row"
        name="Dining"
        itemCount={200}
        full={200}
        onPress={() => toast('Pick')}
      />

      <Head title="PaletteStrip" rows={OD13_MARKERS.paletteStrip} />
      <PaletteStrip
        colours={PALETTE}
        onPress={(h) => toast(h)}
        onInfo={() => toast('Where colours come from')}
      />
      <PaletteStrip colours={[]} loading />
      <Text variant="caption" tone="tertiary">
        Under three colours the strip is hidden (nothing is drawn).
      </Text>

      <Head title="NoteCard" rows={OD13_MARKERS.noteCard} />
      <NoteCard
        text="Keep the teak swing from my mother's house. It has to stay near the window."
        editedLabel="Edited Thu 2 Oct 2026"
        onEdit={() => setEditing(true)}
        onRemove={() => toast('Remove')}
      />
      <NoteCard
        text={`${'Keep the window seat and the old teak swing, and ask about the false ceiling. '.repeat(4)}`}
      />
      <NoteCard
        text={draft}
        editing={editing}
        draft={draft}
        limit={editing ? 200 : undefined}
        onChangeDraft={setDraft}
        onDone={() => setEditing(false)}
        onEdit={() => setEditing(true)}
      />

      <Head title="SwatchChip" rows={OD13_MARKERS.swatchChip} />
      <View style={styles.row}>
        <SwatchChip hex={SAND.hex} name={SAND.name} onPress={() => toast('Swatch')} />
        <SwatchChip
          hex={BRONZE.hex}
          name={BRONZE.name}
          selected={swatch}
          onPress={() => setSwatch((v) => !v)}
        />
        <SwatchChip
          hex={PALE.hex}
          name={PALE.name}
          onPress={() => toast('Swatch')}
          onRemove={() => toast('Remove')}
        />
        <SwatchChip hex={IVORY.hex} name={IVORY.name} side={space[56]} />
      </View>

      <Head title="BoardMessageCard" rows={OD13_MARKERS.boardMessageCard} />
      <BoardMessageCard
        boardName="Living room, Sector 56"
        itemCount={14}
        roomLabel="Living room"
        cover={[PHOTO_A, PHOTO_B, PHOTO_A]}
        state="sent"
        from="Priya M."
        time="5:00 pm"
        onOpen={() => toast('Open board')}
      />
      <BoardMessageCard
        boardName="Living room, Sector 56"
        itemCount={14}
        roomLabel="Living room"
        cover={[PHOTO_A, PHOTO_B, PHOTO_A]}
        state="sending"
      />
      <BoardMessageCard
        boardName="Warm minimal concept"
        itemCount={6}
        roomLabel="Living room"
        cover={[PHOTO_B, PHOTO_A]}
        state="sent"
        madeWithAi
        onOpen={() => toast('Open board')}
      />
      <BoardMessageCard
        boardName="Living room, Sector 56"
        itemCount={14}
        roomLabel="Living room"
        state="no_longer_shared"
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  head: { gap: space[2] },
  row: { flexDirection: 'row', gap: space[12], flexWrap: 'wrap', alignItems: 'flex-start' },
  wrap: { flexDirection: 'row', gap: space[8], flexWrap: 'wrap' },
  half: { flex: 1, minWidth: space[80] + space[56] },
});
