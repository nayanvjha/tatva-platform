import type { SpatialIndex } from '@tatva/contracts';
import { SPATIAL_BAND_LABELS, SPATIAL_PILLAR_LABELS } from '@tatva/contracts';
import { recommendationsForIndex, selectFindings } from '@tatva/design';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { useLoad } from '@/lib/design';
import { featureOn, useFeatures } from '@/lib/features';
import { plansApi } from '@/lib/plans';
import { color, radius, space } from '@/theme';

/**
 * SI (mobile): the read-only Spatial Intelligence panel for the phone plan viewer. It fetches the
 * server-computed index (which uses the project's city), then derives the findings and
 * recommendations on-device with the deterministic `@tatva/design` engine. Read-only: the phone has
 * no editor, so there is no overlay, rescore, PDF or capture here. The index is an estimate and is
 * never shown as a professional assessment (the caveat is fixed). Each part shows only when its
 * feature flag is on.
 */
export function SpatialPanel({ planId }: { planId: string }) {
  const features = useFeatures();
  const { data: index, error } = useLoad<SpatialIndex>(
    () => plansApi.spatialIndex(planId),
    `spatial:${planId}`,
  );

  const findings = useMemo(
    () => (index && featureOn(features, 'spatial_findings') ? selectFindings(index) : []),
    [index, features],
  );
  const recommendations = useMemo(
    () =>
      index && featureOn(features, 'spatial_recommendations') ? recommendationsForIndex(index) : [],
    [index, features],
  );

  if (error) {
    return <Banner tone="warning" title="Could not load the Spatial score." />;
  }
  if (!index) {
    return (
      <Text variant="bodyLg" tone="secondary">
        Working out the score…
      </Text>
    );
  }

  const assessed = index.pillars.filter((p) => p.status === 'assessed');
  const pending = index.pillars.filter((p) => p.status === 'pending');

  return (
    <View style={styles.list} testID="spatial-panel">
      <View style={styles.header}>
        <Text variant="display">
          {index.overall === null ? 'Not scored' : index.overall.toFixed(1)}
        </Text>
        <View style={styles.headerText}>
          <Text variant="title3">
            {index.band ? SPATIAL_BAND_LABELS[index.band] : 'Not enough to score yet'}
          </Text>
          <Text variant="small" tone="tertiary">
            Estimated from the plan. Not a professional assessment.
          </Text>
        </View>
      </View>

      {assessed.map((p) => (
        <View key={p.key} style={styles.row}>
          <View style={styles.rowTop}>
            <Text variant="label">{SPATIAL_PILLAR_LABELS[p.key]}</Text>
            <Text variant="label" tone="secondary">
              {(p.value ?? 0).toFixed(1)}
            </Text>
          </View>
          <Text variant="small" tone="tertiary">
            {p.method} · {p.confidence}
          </Text>
          <Text variant="bodyLg">{p.reason}</Text>
        </View>
      ))}

      {featureOn(features, 'spatial_findings') && findings.length > 0 ? (
        <View style={styles.group} testID="spatial-findings">
          <Text variant="title3">What stands out</Text>
          {findings.map((f) => (
            <Text key={f.id} variant="bodyLg">
              • {f.statement}
            </Text>
          ))}
        </View>
      ) : null}

      {featureOn(features, 'spatial_recommendations') && recommendations.length > 0 ? (
        <View style={styles.group} testID="spatial-recommendations">
          <Text variant="title3">What you could change</Text>
          <Text variant="small" tone="tertiary">
            Easy fixes first. Make changes on a laptop; nothing changes on its own.
          </Text>
          {recommendations.map((r) => (
            <Text key={r.id} variant="bodyLg">
              • {r.title}
              {r.needsProfessionalReview ? ' (needs a professional)' : ''}
            </Text>
          ))}
        </View>
      ) : null}

      {pending.length > 0 ? (
        <View style={styles.group}>
          <Text variant="label" tone="secondary">
            Not yet assessed
          </Text>
          {pending.map((p) => (
            <Text key={p.key} variant="small" tone="tertiary">
              {SPATIAL_PILLAR_LABELS[p.key]}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[12], paddingVertical: space[8] },
  header: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  headerText: { flex: 1, gap: space[4] },
  row: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.card,
    backgroundColor: color.surfaceCard,
  },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between' },
  group: { gap: space[4] },
});
