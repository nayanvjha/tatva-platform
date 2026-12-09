import { verifiedLine, type PublicCheck } from '@tatva/core';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Button } from '../Button';
import { Avatar, Card, ListRow, SampleTag } from '../Display';
import { Text } from '../Text';
import { DETAIL } from './detail-copy';
import { IDEAS } from './copy';

/**
 * The C-02 maker card (tatva-canvas `makerCard()`): Avatar 56, the name in title 3, "{business},
 * {trade}", the verified line as a dense list row that opens H-33, and View profile. The business
 * name and the checks come from the public profile; until it arrives the line reads "Verified by
 * Tatva" (the idea read itself said the maker is verified now) and does not open anything. Once
 * the profile answers "not found" (verification lapsed, MVP-T2-4) the line is gone.
 */
export function MakerCard({
  name,
  business,
  trade,
  sample,
  checks,
  verifiedAt,
  verified,
  onFacts,
  onProfile,
}: {
  name: string;
  business: string | null;
  trade: string;
  sample: boolean;
  /** From the profile, null while it loads or when it could not load. */
  checks: readonly PublicCheck[] | null;
  verifiedAt: string | null;
  /**
   * Verified now (MVP-T2-4, MVP-D-132): the idea's `professional.verified` from a fresh read, and
   * the profile has not since answered "not found". False hides the verified line and the word.
   */
  verified: boolean;
  onFacts?: () => void;
  onProfile: () => void;
}) {
  const line = (checks && verifiedLine(checks, verifiedAt)) ?? DETAIL.verified;
  return (
    <Card testID="idea-maker">
      <View
        style={styles.who}
        accessible
        accessibilityLabel={DETAIL.makerLabel(name, business, trade, verified)}
      >
        <Avatar name={name} size="lg" />
        <View style={styles.texts}>
          <Text variant="title3" numberOfLines={2}>
            {name}
          </Text>
          <Text variant="small" tone="secondary">
            {DETAIL.makerLine(business, trade)}
          </Text>
        </View>
      </View>
      {sample ? <SampleTag /> : null}
      {verified ? (
        <ListRow
          icon="verified"
          title={line}
          dense
          onPress={onFacts}
          accessibilityLabel={onFacts ? DETAIL.verifiedLabel : line}
        />
      ) : null}
      <View style={styles.link}>
        <Button
          label={IDEAS.viewProfile}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onProfile}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  who: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  texts: { flex: 1, minWidth: 0, gap: space[4] },
  link: { alignItems: 'flex-start' },
});
