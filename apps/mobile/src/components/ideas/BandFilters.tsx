import {
  INSPIRATION_LABEL,
  type InspirationBudgetBand,
  type InspirationHomeType,
  type InspirationRoomSize,
} from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChips } from '@/components/canvas/FilterChips';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { space } from '@/theme';

export interface Bands {
  homeType?: InspirationHomeType;
  budget?: InspirationBudgetBand;
  roomSize?: InspirationRoomSize;
}

/** EC-007 words. PROPOSED. */
export const BAND_FILTER_COPY = {
  button: 'Home, budget and size',
  buttonOn: (n: number) => `Home, budget and size (${n})`,
  title: 'Home, budget and size',
  help: 'Shows only projects the professional tagged. Untagged projects are not guessed in.',
  homeType: 'Home type',
  budget: 'Budget',
  roomSize: 'Room size',
  clear: 'Clear these',
  done: 'Done',
} as const;

const chips = (labels: Record<string, string>) =>
  Object.entries(labels).map(([id, label]) => ({ id, label }));

export const bandCount = (b: Bands) => [b.homeType, b.budget, b.roomSize].filter(Boolean).length;

/** EC-007 (EC-I-04): one button and a sheet with the three tag filters, one choice per group. */
export function BandFilters({
  value,
  onChange,
  disabled,
}: {
  value: Bands;
  onChange: (next: Bands) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const n = bandCount(value);
  const pick = <K extends keyof Bands>(key: K, id: string) =>
    onChange({ ...value, [key]: value[key] === id ? undefined : (id as Bands[K]) });
  return (
    <View>
      <Button
        label={n > 0 ? BAND_FILTER_COPY.buttonOn(n) : BAND_FILTER_COPY.button}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        disabled={disabled}
        onPress={() => setOpen(true)}
        testID="ideas-band-filters"
      />
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={BAND_FILTER_COPY.title}
        footer={
          <View style={styles.footer}>
            {n > 0 ? (
              <Button
                label={BAND_FILTER_COPY.clear}
                variant="secondary"
                onPress={() => onChange({})}
              />
            ) : null}
            <Button label={BAND_FILTER_COPY.done} onPress={() => setOpen(false)} />
          </View>
        }
      >
        <View style={styles.body}>
          <Text variant="small" tone="secondary">
            {BAND_FILTER_COPY.help}
          </Text>
          <FilterChips
            variant="search"
            group={BAND_FILTER_COPY.homeType}
            wrap
            chips={chips(INSPIRATION_LABEL.home_type)}
            selected={value.homeType ? [value.homeType] : []}
            onToggle={(id) => pick('homeType', id)}
          />
          <FilterChips
            variant="search"
            group={BAND_FILTER_COPY.budget}
            wrap
            chips={chips(INSPIRATION_LABEL.budget)}
            selected={value.budget ? [value.budget] : []}
            onToggle={(id) => pick('budget', id)}
          />
          <FilterChips
            variant="search"
            group={BAND_FILTER_COPY.roomSize}
            wrap
            chips={chips(INSPIRATION_LABEL.room_size)}
            selected={value.roomSize ? [value.roomSize] : []}
            onToggle={(id) => pick('roomSize', id)}
          />
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: { gap: space[8] },
  body: { gap: space[16] },
});
