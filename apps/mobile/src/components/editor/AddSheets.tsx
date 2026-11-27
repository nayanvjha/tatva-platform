import type { BoardItem, Swatch } from '@tatva/contracts';
import type { LabelPlacement } from '@tatva/core';
import { Icon } from '@tatva/icons/native';
import { useMemo, useState } from 'react';
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { canvasColor, color, FONT, NAMED_COLOURS, radius, size, space } from '@/theme';
import { AITag } from '../ai/AITag';
import { Button } from '../Button';
import { ChoiceCard } from '../Choice';
import { FilterChip, Tabs } from '../Display';
import { EmptyState } from '../EmptyState';
import { AiPictureView } from '../boards/AiPicture';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { EDITOR, LABEL_COLOUR_WORD, LABEL_SIZE_WORD } from './copy';
import { itemName } from './faces';

export type TrayTab = 'items' | 'note' | 'colour' | 'text';

/**
 * The add tray (prompt 62.1 "Add tray", frames "Add tray, Board items" and "Board has no items"):
 * Board items, Note, Colour and Text. "Materials" waits for A5 and "Photo" for the photo policy
 * (D-A4-10, D-A4-11). A tile already placed shows the check and "On the page"; a tap places the
 * item at the centre of the visible page.
 */
export function AddTray({
  visible,
  tab,
  onTab,
  items,
  placed,
  onPlace,
  onAddNote,
  onBrowseIdeas,
  onClose,
  noteSheet,
  colourSheet,
  textSheet,
}: {
  visible: boolean;
  tab: TrayTab;
  onTab: (t: TrayTab) => void;
  items: BoardItem[];
  placed: ReadonlySet<string>;
  onPlace: (item: BoardItem) => void;
  onAddNote: () => void;
  onBrowseIdeas: () => void;
  onClose: () => void;
  noteSheet: React.ReactNode;
  colourSheet: React.ReactNode;
  textSheet: React.ReactNode;
}) {
  const { width } = useWindowDimensions();
  const tile = Math.floor((width - space[20] * 2 - space[8] * 2) / 3);
  return (
    <BottomSheet visible={visible} onClose={onClose} title={EDITOR.add}>
      <Tabs
        tabs={[
          { key: 'items', label: EDITOR.boardItems },
          { key: 'note', label: EDITOR.note },
          { key: 'colour', label: EDITOR.colour },
          { key: 'text', label: EDITOR.text },
        ]}
        value={tab}
        onChange={onTab}
      />
      {tab === 'items' ? (
        items.length === 0 ? (
          <EmptyState
            icon="dashboard"
            title={EDITOR.noItemsTitle}
            body={EDITOR.noItemsBody}
            action={
              <View style={styles.actions}>
                <Button label={EDITOR.addANote} variant="secondary" onPress={onAddNote} />
                <Button label={EDITOR.browseIdeas} variant="tertiary" onPress={onBrowseIdeas} />
              </View>
            }
          />
        ) : (
          <View style={styles.grid}>
            {items.map((item) => (
              <TrayTile
                key={item.id}
                item={item}
                side={tile}
                onPage={placed.has(item.id)}
                onPress={() => onPlace(item)}
              />
            ))}
          </View>
        )
      ) : tab === 'note' ? (
        noteSheet
      ) : tab === 'colour' ? (
        colourSheet
      ) : (
        textSheet
      )}
    </BottomSheet>
  );
}

function TrayTile({
  item,
  side,
  onPage,
  onPress,
}: {
  item: BoardItem;
  side: number;
  onPage: boolean;
  onPress: () => void;
}) {
  const name = itemName(item);
  const gone = item.state !== 'ok';
  return (
    <Pressable
      testID={`tray-${item.id}`}
      accessibilityRole="button"
      accessibilityLabel={onPage ? `${name}, ${EDITOR.onThePage.toLowerCase()}` : name}
      onPress={onPress}
      disabled={gone}
      style={[styles.tile, { width: side }]}
    >
      <View style={[styles.thumb, { width: side, height: side }]}>
        {item.kind === 'colour_swatch' && item.swatch ? (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: item.swatch.hex }]} />
        ) : item.kind === 'note' ? (
          <View style={styles.noteThumb}>
            <Text variant="caption" numberOfLines={5}>
              {item.note_text}
            </Text>
          </View>
        ) : item.kind === 'ai_design' ? (
          <AiPictureView item={item} compact style={StyleSheet.absoluteFill} />
        ) : item.idea ? (
          <Image
            source={{ uri: item.idea.image.url }}
            style={StyleSheet.absoluteFill}
            accessibilityIgnoresInvertColors
          />
        ) : null}
        {item.kind === 'ai_design' ? (
          <View style={styles.tag}>
            <AITag variant={side < 96 ? 'icon' : 'scrim'} />
          </View>
        ) : null}
        {onPage ? (
          <View style={styles.badge}>
            <Icon name="check" size={size.iconSm} color={color.textOnAction} />
          </View>
        ) : null}
      </View>
      <Text variant="caption" numberOfLines={1}>
        {item.kind === 'note' ? `Note: ${name}` : name}
      </Text>
      {onPage ? (
        <Text variant="caption" tone="tertiary">
          {EDITOR.onThePage}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** Note (frame "Note sheet, keyboard open"): counts characters; Add note creates and places it. */
export function NoteForm({
  initial = '',
  limit,
  offline,
  busy,
  editing,
  onSubmit,
}: {
  initial?: string;
  limit: number;
  offline: boolean;
  busy: boolean;
  editing: boolean;
  onSubmit: (text: string) => void;
}) {
  // The parent keys this form by the note being edited, so `initial` is read once.
  const [text, setText] = useState(initial);
  const ok = text.trim().length > 0 && [...text].length <= limit;
  return (
    <View style={styles.form}>
      <TextField
        label={EDITOR.note}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={limit}
        showCounter
        autoFocus
      />
      <Button
        label={editing ? EDITOR.saveNote : EDITOR.addNote}
        onPress={() => onSubmit(text.trim())}
        disabled={!ok || (offline && !editing)}
        reason={offline && !editing ? EDITOR.needsConnection : undefined}
        loading={busy}
      />
    </View>
  );
}

const HEX = /^[0-9a-fA-F]{6}$/;

/**
 * Colour (frames "Colour picker, named" and "hex error"): the thirteen named colours, the board's
 * own colours, a Hex field with a live preview and an optional name. No "Pick from a photo"
 * (D-A4-21).
 */
export function ColourForm({
  palette,
  offline,
  busy,
  onSubmit,
}: {
  palette: Swatch[];
  offline: boolean;
  busy: boolean;
  onSubmit: (swatch: Swatch) => void;
}) {
  const [hex, setHex] = useState('');
  const [name, setName] = useState('');
  const [named, setNamed] = useState<string | null>(null);
  const valid = HEX.test(hex);
  const error = hex.length > 0 && !valid ? EDITOR.hexError : null;
  const pick = (n: string, h: string) => {
    setNamed(n);
    setHex(h.replace('#', '').toUpperCase());
    setName(n);
  };
  return (
    <View style={styles.form}>
      <Text variant="eyebrow" tone="tertiary">
        {EDITOR.namedColours}
      </Text>
      <View
        style={styles.swatches}
        accessibilityRole="radiogroup"
        accessibilityLabel={EDITOR.namedColours}
      >
        {NAMED_COLOURS.map((c) => (
          <Pressable
            key={c.name}
            accessibilityRole="radio"
            accessibilityLabel={`${c.name}, ${c.hex}`}
            accessibilityState={{ checked: named === c.name }}
            onPress={() => pick(c.name, c.hex)}
            style={[styles.swatch, { backgroundColor: c.hex }, named === c.name && styles.swatchOn]}
          />
        ))}
      </View>
      <Text variant="caption" tone="tertiary">
        {EDITOR.brandNote}
      </Text>
      {palette.length > 0 ? (
        <>
          <Text variant="eyebrow" tone="tertiary">
            {EDITOR.coloursOnBoard}
          </Text>
          <View style={styles.swatches}>
            {palette.map((c) => (
              <Pressable
                key={c.hex}
                accessibilityRole="button"
                accessibilityLabel={`${c.name}, ${c.hex.toUpperCase()}`}
                onPress={() => pick(c.name, c.hex)}
                style={[styles.swatch, { backgroundColor: c.hex }]}
              />
            ))}
          </View>
        </>
      ) : null}
      <View style={styles.hexRow}>
        <View style={styles.flex}>
          <TextField
            label={EDITOR.hex}
            prefix="#"
            value={hex}
            onChangeText={(v) => {
              setNamed(null);
              setHex(
                v
                  .replace(/[^0-9a-fA-F]/g, '')
                  .slice(0, 6)
                  .toUpperCase(),
              );
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
            error={error ?? undefined}
          />
        </View>
        <View
          testID="hex-preview"
          style={[styles.preview, valid ? { backgroundColor: `#${hex}` } : null]}
        />
      </View>
      <TextField
        label={EDITOR.nameOptional}
        placeholder={EDITOR.namePlaceholder}
        value={name}
        onChangeText={setName}
        maxLength={40}
      />
      <Button
        label={EDITOR.addColour}
        onPress={() => onSubmit({ hex: `#${hex.toLowerCase()}`, name: name.trim() || `#${hex}` })}
        disabled={!valid || offline}
        reason={offline ? EDITOR.needsConnection : undefined}
        loading={busy}
      />
    </View>
  );
}

export type LabelDraft = Pick<LabelPlacement, 'text' | 'font' | 'size' | 'colour' | 'align'>;

/**
 * Text (frames "Text sheet, Spectral" and "IBM Plex Sans"): the label, two fonts, the type-scale
 * sizes (Eyebrow only in Plex), four inks and three alignments. Labels are canvas-only (D-A4-02).
 */
export function TextForm({
  initial,
  dark,
  editing,
  onSubmit,
}: {
  initial?: LabelDraft;
  dark: boolean;
  editing: boolean;
  onSubmit: (d: LabelDraft) => void;
}) {
  const start = useMemo<LabelDraft>(
    () =>
      initial ?? {
        text: '',
        font: 'spectral',
        size: 'heading',
        colour: dark ? 'ivory' : 'ink',
        align: 'left',
      },
    [initial, dark],
  );
  // The parent keys this form by the label being edited, so `start` is read once.
  const [d, setD] = useState<LabelDraft>(start);
  const set = (patch: Partial<LabelDraft>) => setD((x) => ({ ...x, ...patch }));
  const sizes = [
    'title',
    'heading',
    'body',
    'caption',
    ...(d.font === 'plex' ? ['eyebrow'] : []),
  ] as LabelDraft['size'][];
  return (
    <View style={styles.form}>
      <TextField
        label={EDITOR.label}
        value={d.text}
        onChangeText={(text) => set({ text })}
        maxLength={80}
        showCounter
        autoFocus
      />
      <Text variant="label">{EDITOR.font}</Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <ChoiceCard
            title={EDITOR.spectral}
            selected={d.font === 'spectral'}
            onSelect={() =>
              set({ font: 'spectral', size: d.size === 'eyebrow' ? 'heading' : d.size })
            }
            icon={<Text style={styles.spectralSample}>Aa</Text>}
          />
        </View>
        <View style={styles.flex}>
          <ChoiceCard
            title={EDITOR.plex}
            selected={d.font === 'plex'}
            onSelect={() => set({ font: 'plex' })}
            icon={<Text style={styles.plexSample}>Aa</Text>}
          />
        </View>
      </View>
      <Text variant="label">{EDITOR.size}</Text>
      <View style={styles.chips}>
        {sizes.map((s) => (
          <FilterChip
            key={s}
            single
            label={LABEL_SIZE_WORD[s]}
            selected={d.size === s}
            onPress={() => set({ size: s })}
          />
        ))}
      </View>
      <Text variant="label">{EDITOR.colour}</Text>
      <View style={styles.chips}>
        {(Object.keys(LABEL_COLOUR_WORD) as LabelDraft['colour'][]).map((c) => (
          <FilterChip
            key={c}
            single
            label={LABEL_COLOUR_WORD[c]}
            selected={d.colour === c}
            onPress={() => set({ colour: c })}
          />
        ))}
      </View>
      <Text variant="label">{EDITOR.alignment}</Text>
      <View style={styles.chips}>
        {(['left', 'centre', 'right'] as const).map((a) => (
          <FilterChip
            key={a}
            single
            label={a === 'left' ? EDITOR.left : a === 'centre' ? EDITOR.centre : EDITOR.right}
            selected={d.align === a}
            onPress={() => set({ align: a })}
          />
        ))}
      </View>
      <Button
        label={editing ? EDITOR.saveLabel : EDITOR.addLabel}
        onPress={() => onSubmit({ ...d, text: d.text.trim() })}
        disabled={d.text.trim().length === 0}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  actions: { gap: space[8], alignSelf: 'stretch' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], paddingTop: space[12] },
  tile: { gap: space[4] },
  thumb: { borderRadius: radius.xs, overflow: 'hidden', backgroundColor: color.bgSunken },
  noteThumb: { flex: 1, padding: space[8], backgroundColor: canvasColor.noteCard },
  tag: { position: 'absolute', left: space[4], bottom: space[4] },
  badge: {
    position: 'absolute',
    right: space[4],
    top: space[4],
    width: space[20],
    height: space[20],
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: canvasColor.selection,
  },
  form: { gap: space[12], paddingTop: space[12] },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  swatch: {
    width: size.target,
    height: size.target,
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  swatchOn: { borderWidth: 2, borderColor: canvasColor.selection },
  hexRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space[12] },
  preview: {
    width: size.target,
    height: size.target,
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    marginBottom: space[4],
  },
  row: { flexDirection: 'row', gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  spectralSample: { fontFamily: FONT.display, color: color.textPrimary },
  plexSample: { fontFamily: FONT.text, color: color.textPrimary },
});
