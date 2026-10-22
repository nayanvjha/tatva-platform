import type { CategoryRef, LocalityRef } from '@tatva/contracts';
import { AlertTriangle } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { FilterChip } from '../Display';
import { BottomSheet } from '../Overlays';
import { SearchField } from '../SearchField';
import { Text } from '../Text';
import { ANYWHERE, FILTERS } from './copy';

/** A homeowner can pick up to five areas at once (DISCOVERY-003, 08 §2.4 `locality_ids`). */
export const AREA_LIMIT = 5;
/** The areas shown before "Show all areas" (the sheet draws one row of chips). */
export const AREAS_FOLDED = 6;
export const EXPERIENCE = [null, 3, 5, 10] as const;
export type Experience = (typeof EXPERIENCE)[number];

export interface Filters {
  categoryId: string | null;
  localityIds: string[];
  minYears: Experience;
}

export const NO_FILTERS: Filters = { categoryId: null, localityIds: [], minYears: null };

/**
 * The live count under the filters (H-31 filter sheet): the screen asks the server for the count
 * of the draft filters and passes the answer here. `null` while counting.
 */
export type FilterCount =
  | { state: 'counting' }
  | { state: 'ready'; total: number }
  | { state: 'failed' }
  | { state: 'offline' };

/**
 * The filter sheet (H-31, 08.2): trade (one), area (up to five, "Anywhere in Gurugram" clears
 * the others), experience (Any, 3+, 5+, 10+). Controlled: the screen owns the draft and the count.
 * The button says the live count; it is disabled while counting, at zero and offline, and says
 * "Show results" when the count could not be fetched (applying still works).
 */
export function FilterSheet({
  visible,
  onClose,
  trades,
  areas,
  draft,
  onChange,
  count,
  onApply,
}: {
  visible: boolean;
  onClose: () => void;
  trades: readonly CategoryRef[];
  areas: readonly LocalityRef[];
  draft: Filters;
  onChange: (next: Filters) => void;
  count: FilterCount;
  onApply: () => void;
}) {
  const [allAreas, setAllAreas] = useState(false);
  const [query, setQuery] = useState('');
  const atLimit = draft.localityIds.length >= AREA_LIMIT;
  const q = query.trim().toLowerCase();
  const shownAreas = allAreas
    ? areas.filter((a) => !q || a.name.toLowerCase().includes(q))
    : areas.slice(0, AREAS_FOLDED);
  const dirty =
    draft.categoryId !== null || draft.localityIds.length > 0 || draft.minYears !== null;

  const toggleArea = (id: string) => {
    const on = draft.localityIds.includes(id);
    if (!on && atLimit) return;
    onChange({
      ...draft,
      localityIds: on ? draft.localityIds.filter((x) => x !== id) : [...draft.localityIds, id],
    });
  };

  const button = (() => {
    switch (count.state) {
      case 'counting':
        return <Button label={FILTERS.counting} onPress={onApply} disabled loading />;
      case 'offline':
        return (
          <Button label={FILTERS.counting} onPress={onApply} disabled reason={FILTERS.offline} />
        );
      case 'failed':
        return <Button label={FILTERS.countFailed} onPress={onApply} />;
      case 'ready':
        return count.total === 0 ? (
          <Button label={FILTERS.none} onPress={onApply} disabled />
        ) : (
          <Button label={FILTERS.show(count.total)} onPress={onApply} />
        );
    }
  })();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={FILTERS.title}
      tabletPanel
      footer={button}
    >
      <View style={styles.clear}>
        <Button
          label={FILTERS.clearAll}
          variant="tertiary"
          size="md"
          fullWidth={false}
          disabled={!dirty}
          onPress={() => onChange(NO_FILTERS)}
        />
      </View>

      <Group title={FILTERS.trade}>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {trades.map((t) => (
            <FilterChip
              key={t.id}
              single
              label={t.name}
              selected={draft.categoryId === t.id}
              onPress={() =>
                onChange({ ...draft, categoryId: draft.categoryId === t.id ? null : t.id })
              }
            />
          ))}
        </View>
      </Group>

      <Group title={FILTERS.area}>
        <View style={styles.limit}>
          {atLimit ? (
            <AlertTriangle
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.warningText}
            />
          ) : null}
          <Text
            variant="caption"
            style={{ color: atLimit ? color.warningText : color.textTertiary }}
          >
            {FILTERS.areaLimit}
          </Text>
        </View>
        {allAreas ? (
          <SearchField
            value={query}
            onChangeText={setQuery}
            label="Search areas"
            placeholder="Search areas"
          />
        ) : null}
        <View style={styles.chips}>
          <FilterChip
            label={ANYWHERE}
            selected={draft.localityIds.length === 0}
            onPress={() => onChange({ ...draft, localityIds: [] })}
          />
          {shownAreas.map((a) => (
            <FilterChip
              key={a.id}
              label={a.name}
              selected={draft.localityIds.includes(a.id)}
              onPress={() => toggleArea(a.id)}
            />
          ))}
        </View>
        {!allAreas && areas.length > AREAS_FOLDED ? (
          <Button
            label={FILTERS.showAllAreas}
            variant="tertiary"
            size="md"
            fullWidth={false}
            onPress={() => setAllAreas(true)}
          />
        ) : null}
      </Group>

      <Group title={FILTERS.experience}>
        <View accessibilityRole="radiogroup">
          {EXPERIENCE.map((n) => (
            <Radio
              key={n ?? 'any'}
              label={n === null ? FILTERS.any : FILTERS.years(n)}
              selected={draft.minYears === n}
              onSelect={() => onChange({ ...draft, minYears: n })}
            />
          ))}
        </View>
      </Group>
    </BottomSheet>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  clear: { alignItems: 'flex-end' },
  group: { gap: space[12], paddingBottom: space[24] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  limit: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
});
