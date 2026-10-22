import type { LocalityRef } from '@tatva/contracts';
import { Check } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet } from '../Overlays';
import { Bone } from '../pro/parts';
import { SearchField } from '../SearchField';
import { Text } from '../Text';
import { ANYWHERE, AREA_SHEET } from './copy';

export type AreaSheetState = 'ready' | 'loading' | 'failed';

/**
 * The area sheet (H-30, 08.2): single choice; tapping a row applies it and closes. "Anywhere in
 * Gurugram" first, then the seeded Gurugram localities (F-13). "Search areas" filters the loaded
 * list on the phone; no request is sent. A signed-in homeowner with no saved area reads one
 * caption that this choice is for now. Loading, no match and load failed as drawn.
 */
export function AreaSheet({
  visible,
  onClose,
  areas,
  selectedId,
  onChoose,
  state = 'ready',
  onRetry,
  noSavedArea = false,
}: {
  visible: boolean;
  onClose: () => void;
  areas: readonly LocalityRef[];
  selectedId: string | null;
  onChoose: (area: LocalityRef | null) => void;
  state?: AreaSheetState;
  onRetry?: () => void;
  noSavedArea?: boolean;
}) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = useMemo(
    () => (q ? areas.filter((a) => a.name.toLowerCase().includes(q)) : areas),
    [areas, q],
  );
  const choose = (area: LocalityRef | null) => {
    onChoose(area);
    onClose();
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title={AREA_SHEET.title} tabletPanel>
      {noSavedArea && state === 'ready' ? (
        <Text variant="small" tone="secondary">
          {AREA_SHEET.noSavedArea}
        </Text>
      ) : null}
      {state === 'failed' ? (
        <View style={styles.message}>
          <Text variant="body">{AREA_SHEET.failed}</Text>
          <Text variant="small" tone="secondary">
            {AREA_SHEET.failedHelp}
          </Text>
          {onRetry ? (
            <Button label={AREA_SHEET.retry} variant="secondary" onPress={onRetry} />
          ) : null}
        </View>
      ) : (
        <>
          <SearchField
            value={query}
            onChangeText={setQuery}
            label={AREA_SHEET.search}
            placeholder={AREA_SHEET.search}
          />
          {state === 'loading' ? (
            <View
              style={styles.list}
              accessibilityLabel="Loading areas"
              accessibilityState={{ busy: true }}
            >
              {Array.from({ length: 8 }, (_, i) => (
                <Bone key={i} height={space[20]} width={i % 2 ? '60%' : '45%'} />
              ))}
            </View>
          ) : q && matches.length === 0 ? (
            <View style={styles.message}>
              <Text variant="body">{AREA_SHEET.noMatch(query.trim())}</Text>
              <Text variant="small" tone="secondary">
                {AREA_SHEET.noMatchHelp}
              </Text>
            </View>
          ) : (
            <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
              {q ? null : (
                <AreaRow name={ANYWHERE} on={selectedId === null} onPress={() => choose(null)} />
              )}
              {matches.map((a) => (
                <AreaRow
                  key={a.id}
                  name={a.name}
                  on={a.id === selectedId}
                  onPress={() => choose(a)}
                />
              ))}
            </ScrollView>
          )}
        </>
      )}
    </BottomSheet>
  );
}

function AreaRow({ name, on, onPress }: { name: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: on }}
      accessibilityLabel={name}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
    >
      <Text variant="body" style={[styles.flex, on && styles.on]}>
        {name}
      </Text>
      {on ? (
        <Check
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.actionPrimary}
        />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  message: { gap: space[8], paddingVertical: space[16] },
  list: { gap: space[16], paddingVertical: space[12] },
  scroll: { maxHeight: 420 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: size.row,
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  rowPressed: { backgroundColor: color.bgSubtle },
  flex: { flex: 1 },
  on: { fontWeight: '500' },
});
