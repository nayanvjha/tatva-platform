import type { BenchOption, BenchProposal, SceneObject, WallSide } from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card, FilterChip } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { designApi } from '@/lib/design';
import { space } from '@/theme';

export const BENCH = {
  title: 'Size a bench',
  sub: 'Three lengths for one wall, with seats, space in front and a span check.',
  wall: 'Which wall?',
  run: 'Show bench sizes',
  saveFirst: 'Save your changes first: sizes come from the last saved plan.',
  failed: "The sizes didn't load. Try again.",
  place: 'Place this bench',
  recommended: 'Suggested',
  misses: (mm: number) => `Does not fit: ${mm} mm too long for the clear run.`,
  seats: (c: number, t: number) => `Seats ${c} comfortably, ${t} at a squeeze`,
  front: (mm: number) => `${mm} mm clear in front`,
  screening:
    'Values to confirm with a professional before ordering. A screening check, not an engineering approval.',
};

const WALLS: { key: WallSide; label: string }[] = [
  { key: 'north', label: 'Top' },
  { key: 'east', label: 'Right' },
  { key: 'south', label: 'Bottom' },
  { key: 'west', label: 'Left' },
];

function OptionCard({
  option,
  onPlace,
}: {
  option: BenchOption;
  onPlace: (o: SceneObject) => void;
}) {
  const fits = option.object !== null;
  return (
    <Card testID={`bench-option-${option.key}`}>
      <Text variant="label">
        {option.label}
        {option.recommended ? ` · ${BENCH.recommended}` : ''}
      </Text>
      <Text variant="small" tone="secondary">
        {`${option.length_mm} mm long, ${option.depth_mm} mm deep`}
      </Text>
      {fits ? (
        <>
          <Text variant="small">{BENCH.seats(option.seats_comfortable, option.seats_tight)}</Text>
          {option.front_clear_mm !== null ? (
            <Text variant="small">{BENCH.front(option.front_clear_mm)}</Text>
          ) : null}
          {option.reasons.map((r) => (
            <Text key={r} variant="caption" tone="tertiary">
              {r}
            </Text>
          ))}
        </>
      ) : (
        <Text variant="small" testID={`bench-miss-${option.key}`}>
          {BENCH.misses(option.shortfall_mm ?? 0)}
        </Text>
      )}
      {option.warnings.slice(fits ? 0 : 1).map((w) => (
        <Text key={w} variant="caption" tone="secondary">
          {w}
        </Text>
      ))}
      {fits ? (
        <Button
          label={BENCH.place}
          variant="secondary"
          size="sm"
          fullWidth={false}
          onPress={() => onPlace(option.object!)}
        />
      ) : null}
    </Card>
  );
}

/**
 * DS-04 "Size a bench" (TB-7, D-TB-46, D-TB-47): pick a wall, get the three options from the bench
 * engine for the last saved plan, place one. An option that does not fit says by how much and has no
 * place button (TC-04). The values are D-AID-27 (REVIEW), so every option carries the screening line.
 */
export function BenchSizer({
  projectId,
  dirty,
  onPlace,
}: {
  projectId: string;
  dirty: boolean;
  onPlace: (o: SceneObject) => void;
}) {
  const [wall, setWall] = useState<WallSide>('west');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [proposal, setProposal] = useState<BenchProposal | null>(null);

  async function load() {
    setBusy(true);
    setFailed(false);
    try {
      setProposal(await designApi.benchOptions(projectId, { wall, users: 2 }));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.group} testID="bench-sizer">
      <Text variant="label">{BENCH.title}</Text>
      <Text variant="caption" tone="tertiary">
        {BENCH.sub}
      </Text>
      <View style={styles.chips} accessibilityLabel={BENCH.wall}>
        {WALLS.map((w) => (
          <FilterChip
            key={w.key}
            single
            label={w.label}
            selected={wall === w.key}
            onPress={() => setWall(w.key)}
          />
        ))}
      </View>
      {failed ? <Banner tone="danger" title={BENCH.failed} /> : null}
      <Button
        label={BENCH.run}
        variant="secondary"
        size="md"
        disabled={dirty || busy}
        reason={dirty ? BENCH.saveFirst : undefined}
        loading={busy}
        onPress={() => void load()}
      />
      <BottomSheet
        visible={proposal !== null}
        onClose={() => setProposal(null)}
        title={BENCH.title}
      >
        <View style={styles.group}>
          {proposal?.options.map((o) => (
            <OptionCard
              key={o.key}
              option={o}
              onPlace={(obj) => {
                setProposal(null);
                onPlace(obj);
              }}
            />
          ))}
          <Text variant="caption" tone="tertiary">
            {BENCH.screening}
          </Text>
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
