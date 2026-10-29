import type { ValidationFinding, ValidationReport } from '@tatva/contracts';
import { CircleCheck, Info, TriangleAlert } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { StatusPill } from '@/components/Display';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { BASIS_LABEL, DS, READINESS_LABEL, STATE_LABEL } from './copy';

const ORDER = { error: 0, warning: 1, info: 2 } as const;

/**
 * The validator's findings (deterministic, `@tatva/design`): each says the rule, what was measured
 * against what is asked, how the rule is known (code, guideline, unverified starting value or
 * geometry) and which measurement state it rests on. Tapping a finding selects its object.
 */
export function Findings({
  report,
  onSelect,
}: {
  report: ValidationReport;
  onSelect?: (id: string) => void;
}) {
  const list = [...report.findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const problems = report.errors + report.warnings;
  return (
    <View style={styles.wrap} testID="findings">
      <View style={styles.head}>
        <Text variant="label">{DS.checks}</Text>
        <StatusPill
          tone={
            report.readiness === 'concept_only'
              ? 'warning'
              : report.readiness === 'ready_for_review'
                ? 'success'
                : 'info'
          }
          icon={
            report.readiness === 'concept_only'
              ? TriangleAlert
              : report.readiness === 'ready_for_review'
                ? CircleCheck
                : Info
          }
          label={READINESS_LABEL[report.readiness]}
        />
      </View>
      {problems === 0 ? (
        <Text variant="small" tone="secondary">
          {DS.allClear}
        </Text>
      ) : null}
      {list.map((f, i) => (
        <FindingRow key={`${f.rule_id}-${i}`} f={f} onSelect={onSelect} />
      ))}
    </View>
  );
}

function FindingRow({ f, onSelect }: { f: ValidationFinding; onSelect?: (id: string) => void }) {
  const target = f.object_ids[0];
  const measured =
    f.measured_mm !== null && f.required_mm !== null
      ? ` ${f.measured_mm.toLocaleString('en-IN')} of ${f.required_mm.toLocaleString('en-IN')} mm.`
      : '';
  return (
    <Pressable
      accessibilityRole={target && onSelect ? 'button' : 'text'}
      onPress={target && onSelect ? () => onSelect(target) : undefined}
      style={styles.row}
      testID={`finding-${f.rule_id}`}
    >
      <Text variant="small" tone={f.severity === 'error' ? 'danger' : 'primary'}>
        {f.severity === 'error' ? 'Must fix: ' : f.severity === 'warning' ? 'Check: ' : ''}
        {f.message}
      </Text>
      <Text variant="caption" tone="tertiary">
        {f.rule_id} · {BASIS_LABEL[f.basis]}
        {f.depends_on_state ? ` · ${STATE_LABEL[f.depends_on_state]} size` : ''}
        {measured}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12] },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space[8],
  },
  row: { gap: space[2] },
});
