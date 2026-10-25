import { Pencil, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { IconButton } from '../IconButton';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { COPY, fmt } from './copy';

/** A note longer than this many characters is clamped with "More" (component 69.18). */
export const NOTE_MORE_THRESHOLD = 180;
export const NOTE_CLAMP_LINES = 6;

/**
 * NoteCard (component 69.18, prompt 61 B-02): a short written note on a board, plain text on the
 * card ground with a hairline and tile radius. Read-only when it has no `onEdit` and `onRemove`
 * (B-06). A long note clamps to six lines with "More". Editing is inline with the label "Note";
 * the counter shows only when a `limit` is passed, because the limit is `{n}` in settings and
 * never has a default here (OD-12). Notes belong to the board owner: no comments, no formatting.
 */
export function NoteCard({
  text,
  limit,
  editing = false,
  draft,
  editedLabel,
  onChangeDraft,
  onDone,
  onEdit,
  onRemove,
}: {
  text: string;
  /** Characters allowed, from settings; undefined hides the counter and sets no cap. */
  limit?: number;
  editing?: boolean;
  draft?: string;
  /** "Edited Thu 2 Oct 2026", B-02 only. */
  editedLabel?: string;
  onChangeDraft?: (value: string) => void;
  onDone?: () => void;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const long = text.length > NOTE_MORE_THRESHOLD;

  if (editing) {
    const value = draft ?? text;
    return (
      <View style={styles.card} testID="note-editing">
        <TextField
          label={COPY['B02.note.label']}
          placeholder={COPY['B02.note.placeholder']}
          value={value}
          onChangeText={onChangeDraft ?? (() => undefined)}
          multiline
          maxLength={limit}
          showCounter={limit !== undefined}
          counterStyle="spaced"
        />
        <Button
          label={COPY['B02.note.done']}
          variant="secondary"
          size="md"
          fullWidth={false}
          onPress={onDone ?? (() => undefined)}
        />
      </View>
    );
  }

  return (
    <View style={styles.card} accessible={false} testID="note-card">
      <Text
        variant="body"
        numberOfLines={open ? undefined : NOTE_CLAMP_LINES}
        accessibilityLabel={fmt.noteLabel(text)}
      >
        {text}
      </Text>
      {long ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={open ? COPY['B02.note.less'] : COPY['B02.note.more']}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((o) => !o)}
          style={styles.more}
        >
          <Text variant="label" tone="link">
            {open ? COPY['B02.note.less'] : COPY['B02.note.more']}
          </Text>
        </Pressable>
      ) : null}
      {editedLabel ? (
        <Text variant="caption" tone="tertiary">
          {editedLabel}
        </Text>
      ) : null}
      {onEdit || onRemove ? (
        <View style={styles.actions}>
          {onEdit ? (
            <IconButton
              icon={Pencil}
              label={COPY['B02.note.edit']}
              iconSize={size.iconMd}
              onPress={onEdit}
            />
          ) : null}
          {onRemove ? (
            <IconButton
              icon={Trash2}
              label={COPY['B02.note.remove']}
              iconSize={size.iconMd}
              onPress={onRemove}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  more: { minHeight: size.target, minWidth: size.target, justifyContent: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
});
