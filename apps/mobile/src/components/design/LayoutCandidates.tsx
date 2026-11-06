import type { AdaptCandidateV2, DesignSceneV2 } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card, Disclosure } from '@/components/Display';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { DS } from './copy';
import { PlanView } from './PlanView';

/**
 * The adapt candidates view (DS-03 "Adapt to my room"), shared with the TB-9 assistant: one card
 * per layout with its plan, the checks, "Why these pieces" and "Use this layout". The assistant
 * passes `why` for its "Why this one" line from the brief's weights.
 */
export function LayoutCandidates({
  candidates,
  lead,
  saving,
  onUse,
  why,
}: {
  candidates: readonly AdaptCandidateV2[];
  lead: string;
  saving: boolean;
  onUse: (scene: DesignSceneV2) => void;
  why?: (c: AdaptCandidateV2) => string | null;
}) {
  return (
    <View style={styles.group} testID="candidates">
      <Text variant="caption" tone="tertiary">
        {lead}
      </Text>
      {candidates.map((c) => {
        const reason = why?.(c) ?? null;
        return (
          <Card key={c.strategy} testID={`candidate-${c.strategy}`}>
            <Text variant="title3">{c.title}</Text>
            <Text variant="small" tone="secondary">
              {c.intent}
            </Text>
            <PlanView scene={c.scene} report={c.validation} interactive={false} maxHeight={260} />
            <Text variant="caption" tone="tertiary">
              {c.validation.errors} to fix · {c.validation.warnings} to check
              {c.unplaced.length
                ? ` · Could not fit: ${c.unplaced.join(', ').replace('_', ' ')}`
                : ''}
            </Text>
            {reason ? (
              <View style={styles.why} testID={`why-${c.strategy}`}>
                <Text variant="label">{DS.whyThisOne}</Text>
                <Text variant="caption" tone="secondary">
                  {reason}
                </Text>
              </View>
            ) : null}
            <Disclosure title={DS.whyPieces}>
              {c.picks.map((p) => (
                <Text key={p.object_id} variant="caption" tone="secondary">
                  {c.scene.objects.find((o) => o.id === p.object_id)?.label}:{' '}
                  {p.signals.map((s) => s.reason).join('; ')}
                </Text>
              ))}
            </Disclosure>
            <Button
              label={DS.useLayout}
              size="md"
              loading={saving}
              onPress={() => onUse(c.scene)}
            />
          </Card>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[12] },
  why: { gap: space[2] },
});
