import type { RuleOverride, ValidationFinding, ValidationReport } from '@tatva/contracts';
import { DEFAULT_RULES, OVERRIDABLE_RULE_IDS, parseLength, ruleKeyFor } from '@tatva/design';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { StatusPill } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { TextField } from '@/components/TextField';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { liveDesignRules } from '@/lib/design-rules';
import { BASIS_LABEL, DS, READINESS_LABEL, STATE_LABEL } from './copy';

/** Whether a finding's rule may be changed for a project (D-TB-61): Tatva assumptions only. */
export function canOverride(f: ValidationFinding): boolean {
  return f.basis === 'assumption' && OVERRIDABLE_RULE_IDS.includes(f.rule_id);
}

/**
 * The value the rule asks now: the project's override if any, else the live rule table's (AI3-03:
 * the active rulebook value the validator also uses, compiled defaults until fetched).
 */
export function currentRuleValue(
  ruleId: string,
  overrides: readonly RuleOverride[],
): number | null {
  const o = overrides.find((x) => x.rule_id === ruleId)?.values.value_mm;
  if (o !== undefined) return o;
  const key = ruleKeyFor(ruleId);
  return key ? liveDesignRules()[key].value_mm : null;
}

const ruleTitle = (ruleId: string) => {
  const key = ruleKeyFor(ruleId);
  return key ? DEFAULT_RULES[key].title : ruleId;
};

const ORDER = { error: 0, warning: 1, info: 2 } as const;

/**
 * The validator's findings (deterministic, `@tatva/design`): each says the rule, what was measured
 * against what is asked, how the rule is known (code, guideline, unverified starting value or
 * geometry) and which measurement state it rests on. Tapping a finding selects its object.
 */
export function Findings({
  report,
  onSelect,
  overrides,
  onSetOverride,
  onRemoveOverride,
}: {
  report: ValidationReport;
  onSelect?: (id: string) => void;
  /** TB-8 (D-TB-61): the project's overrides; with `onSetOverride` the editor offers changes. */
  overrides?: readonly RuleOverride[];
  onSetOverride?: (o: RuleOverride) => boolean;
  onRemoveOverride?: (ruleId: string) => void;
}) {
  const list = [...report.findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const problems = report.errors + report.warnings;
  const [changing, setChanging] = useState<string | null>(null);
  const editable = Boolean(onSetOverride);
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
              ? 'status-warning'
              : report.readiness === 'ready_for_review'
                ? 'status-success'
                : 'status-info'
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
        <FindingRow
          key={`${f.rule_id}-${i}`}
          f={f}
          onSelect={onSelect}
          onChange={editable && canOverride(f) ? () => setChanging(f.rule_id) : undefined}
        />
      ))}
      {overrides?.length ? (
        <View style={styles.group} testID="overrides">
          <Text variant="label">{DS.overrides}</Text>
          {overrides.map((o) => (
            <View key={o.rule_id} style={styles.override} testID={`override-${o.rule_id}`}>
              <View style={styles.flex}>
                <Text variant="small">
                  {DS.overrideRow(`${o.rule_id} ${ruleTitle(o.rule_id)}`, o.values.value_mm)}
                </Text>
                <Text variant="caption" tone="tertiary">
                  Reason: {o.reason}
                </Text>
              </View>
              {onRemoveOverride ? (
                <Button
                  label={DS.remove}
                  accessibilityLabel={`Remove the change to ${o.rule_id}`}
                  variant="tertiary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => onRemoveOverride(o.rule_id)}
                />
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {changing && onSetOverride ? (
        <OverrideSheet
          ruleId={changing}
          current={currentRuleValue(changing, overrides ?? [])}
          existing={overrides?.find((o) => o.rule_id === changing) ?? null}
          onClose={() => setChanging(null)}
          onSave={(o) => {
            if (onSetOverride(o)) setChanging(null);
          }}
        />
      ) : null}
    </View>
  );
}

/** "Change this value for this project": a new value and a required reason (10 to 300). */
function OverrideSheet({
  ruleId,
  current,
  existing,
  onClose,
  onSave,
}: {
  ruleId: string;
  current: number | null;
  existing: RuleOverride | null;
  onClose: () => void;
  onSave: (o: RuleOverride) => void;
}) {
  const [value, setValue] = useState(
    existing?.values.value_mm !== undefined ? String(existing.values.value_mm) : '',
  );
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [errors, setErrors] = useState<{ value?: string; reason?: string }>({});
  const save = () => {
    const mm = parseLength(value);
    const next: { value?: string; reason?: string } = {};
    if (mm === null || mm < 0 || mm > 100_000)
      next.value = 'Enter a length like 450, 45 cm or 1 ft 6 in';
    const r = reason.trim();
    if (r.length < 10) next.reason = DS.overrideReasonShort;
    if (r.length > 300) next.reason = 'Keep the reason to 300 characters';
    setErrors(next);
    if (next.value || next.reason || mm === null) return;
    onSave({ rule_id: ruleId, values: { value_mm: mm }, reason: r, by_user_id: null, at: null });
  };
  return (
    <BottomSheet
      visible
      onClose={onClose}
      title={DS.overrideTitle}
      footer={<Button label={DS.overrideSave} onPress={save} />}
    >
      <View style={styles.group} testID="override-sheet">
        <Text variant="label">
          {ruleId} {ruleTitle(ruleId)}
        </Text>
        <Text variant="small" tone="secondary">
          {DS.overrideLead}
        </Text>
        {current !== null ? (
          <Text variant="small" testID="override-current">
            {DS.overrideNow(current)}
          </Text>
        ) : null}
        <TextField
          label={DS.overrideValue}
          value={value}
          onChangeText={setValue}
          error={errors.value}
          testID="override-value"
        />
        <TextField
          label={DS.overrideReason}
          value={reason}
          onChangeText={setReason}
          helper={`${DS.overrideReasonHint} ${reason.trim().length} of 300.`}
          error={errors.reason}
          maxLength={300}
          multiline
          testID="override-reason"
        />
      </View>
    </BottomSheet>
  );
}

function FindingRow({
  f,
  onSelect,
  onChange,
}: {
  f: ValidationFinding;
  onSelect?: (id: string) => void;
  onChange?: () => void;
}) {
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
      {onChange ? (
        <Button
          label={DS.changeValue}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onChange}
          accessibilityLabel={`${DS.changeValue}: ${f.rule_id}`}
        />
      ) : null}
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
  group: { gap: space[8] },
  override: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
});
