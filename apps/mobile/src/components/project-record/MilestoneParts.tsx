import {
  MILESTONE_CONDITION_MAX,
  MILESTONE_TITLE_MAX,
  type EstimateMilestone,
  type EstimateMilestoneInput,
  type MilestoneStatus,
} from '@tatva/contracts';
import type { IconName } from '@tatva/icons/native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { StatusPill } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { Select } from '@/components/Select';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { paiseFrom } from '@/lib/pro-tools';
import { inr } from '@/lib/project-record';
import { color, radius, size, space, type Tone } from '@/theme';
import { isoFromParts, todayIst } from './milestone-api';
import { dateInWords, MILESTONE, MONTH_NAMES } from './milestone-copy';

/**
 * Parts shared by the milestone screens (W4.04): the status pill (always with its words), a date
 * field written as day, month and year with the date read back in words, the agreed milestones as
 * PR-02 lists them under the payment terms, and the PR-11 add or edit sheet. Tokens only.
 */

const PILL: Record<MilestoneStatus, { tone: Tone; icon: IconName }> = {
  planned: { tone: 'neutral', icon: 'status-not-started' },
  in_progress: { tone: 'info', icon: 'status-pending' },
  submitted: { tone: 'warning', icon: 'status-attention' },
  confirmed: { tone: 'success', icon: 'status-success' },
  issue_raised: { tone: 'danger', icon: 'status-danger' },
  withdrawn: { tone: 'neutral', icon: 'status-blocked' },
};

export function MilestonePill({ status, label }: { status: MilestoneStatus; label: string }) {
  const p = PILL[status];
  return <StatusPill tone={p.tone} icon={p.icon} label={label} />;
}

/** The parts of a `YYYY-MM-DD` date, or empty parts. */
function partsOf(iso: string | null): { day: string; month: string; year: string } {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso) : null;
  return m
    ? { day: String(Number(m[3])), month: String(Number(m[2])), year: m[1]! }
    : { day: '', month: '', year: '' };
}

/**
 * A date as day, month and year (no native picker in the kit). Reports the date as `YYYY-MM-DD`, or
 * null while it is not a real calendar date, and reads a valid one back in words.
 */
export function DateField({
  label,
  initial,
  onChange,
  error,
  testID = 'date',
}: {
  label: string;
  initial: string | null;
  onChange: (iso: string | null) => void;
  error?: string | null;
  testID?: string;
}) {
  const [parts, setParts] = useState(() => partsOf(initial));
  const iso = isoFromParts(parts.day, parts.month, parts.year);
  const set = (next: Partial<typeof parts>) => {
    const p = { ...parts, ...next };
    setParts(p);
    onChange(isoFromParts(p.day, p.month, p.year));
  };
  return (
    <View style={styles.date} testID={testID}>
      <Text variant="label">{label}</Text>
      <View style={styles.dateRow}>
        <View style={styles.dateDay}>
          <TextField
            label={MILESTONE.day}
            value={parts.day}
            onChangeText={(t) => set({ day: t.replace(/\D/g, '').slice(0, 2) })}
            keyboardType="number-pad"
            maxLength={2}
            testID={`${testID}-day`}
          />
        </View>
        <View style={styles.dateMonth}>
          <Select
            label={MILESTONE.month}
            value={parts.month || null}
            options={MONTH_NAMES.map((name, i) => ({ value: String(i + 1), label: name }))}
            onChange={(v) => set({ month: v })}
          />
        </View>
        <View style={styles.dateYear}>
          <TextField
            label={MILESTONE.year}
            value={parts.year}
            onChangeText={(t) => set({ year: t.replace(/\D/g, '').slice(0, 4) })}
            keyboardType="number-pad"
            maxLength={4}
            testID={`${testID}-year`}
          />
        </View>
      </View>
      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : iso ? (
        <Text variant="caption" tone="secondary" testID={`${testID}-words`}>
          {MILESTONE.datePreview(iso)}
        </Text>
      ) : null}
    </View>
  );
}

/** One agreed milestone in a card row: stage, title, date in words, condition, agreed amount. */
export function MilestoneTermRow({
  m,
  index,
  first = false,
}: {
  m: EstimateMilestone | EstimateMilestoneInput;
  index: number;
  first?: boolean;
}) {
  const amount = m.agreed_amount_paise ?? null;
  return (
    <View style={[styles.row, !first && styles.rowEdge]} testID={`milestone-term-${index + 1}`}>
      <Text variant="caption" tone="tertiary">
        {MILESTONE.stage(index + 1)}
      </Text>
      <Text variant="label">{m.title}</Text>
      <Text variant="caption" tone="secondary">
        {MILESTONE.planned(m.planned_date)}
      </Text>
      {m.agreed_condition?.trim() ? (
        <Text variant="small" tone="secondary">
          {m.agreed_condition}
        </Text>
      ) : null}
      {amount !== null ? (
        <View style={styles.amountRow}>
          <Text variant="small" tone="secondary" style={styles.flex}>
            {MILESTONE.agreedAmount}
          </Text>
          <Text variant="small" numberOfLines={1} style={styles.tabular}>
            {inr(amount)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** PR-02: the milestones of a version, under the payment terms. Nothing when there are none. */
export function MilestoneTerms({ milestones }: { milestones: readonly EstimateMilestone[] }) {
  if (milestones.length === 0) return null;
  return (
    <View style={styles.section} testID="milestone-terms">
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
        {MILESTONE.section}
      </Text>
      <View style={styles.card}>
        {milestones.map((m, i) => (
          <MilestoneTermRow key={m.milestone_key} m={m} index={i} first={i === 0} />
        ))}
      </View>
    </View>
  );
}

const rupeesText = (paise: number | null | undefined) =>
  paise === null || paise === undefined
    ? ''
    : (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });

/**
 * PR-11: add or edit one milestone. Saves only a valid milestone (title, a real date not before
 * today for a new one, an amount in rupees or nothing), so the draft never holds one the server
 * refuses.
 */
export function MilestoneSheet({
  visible,
  initial,
  onSave,
  onRemove,
  onClose,
}: {
  visible: boolean;
  initial: EstimateMilestoneInput | null;
  onSave: (m: EstimateMilestoneInput) => void;
  onRemove?: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [date, setDate] = useState<string | null>(initial?.planned_date ?? null);
  const [condition, setCondition] = useState(initial?.agreed_condition ?? '');
  const [amount, setAmount] = useState(rupeesText(initial?.agreed_amount_paise));
  const [tried, setTried] = useState(false);

  const titleOk = title.trim().length > 0;
  const amountPaise = amount.trim() ? paiseFrom(amount) : null;
  const amountOk = !amount.trim() || amountPaise !== null;
  // A milestone already sent keeps its date; a new one starts today or later.
  const past = !!date && !initial?.milestone_key && date < todayIst();
  const dateError = !tried ? null : !date ? MILESTONE.dateError : past ? MILESTONE.datePast : null;

  const save = () => {
    setTried(true);
    if (!titleOk || !date || past || !amountOk) return;
    onSave({
      ...(initial?.milestone_key ? { milestone_key: initial.milestone_key } : {}),
      title: title.trim(),
      planned_date: date,
      agreed_condition: condition.trim(),
      agreed_amount_paise: amountPaise,
    });
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={initial ? MILESTONE.edit : MILESTONE.add}
      footer={
        <View style={styles.foot}>
          <Button
            label={initial ? MILESTONE.save : MILESTONE.add}
            onPress={save}
            testID="milestone-save"
          />
          {onRemove ? (
            <Button label={MILESTONE.remove} variant="destructive" onPress={onRemove} />
          ) : null}
        </View>
      }
    >
      <View style={styles.body} testID="milestone-sheet">
        <TextField
          label={MILESTONE.fieldTitle}
          value={title}
          onChangeText={setTitle}
          placeholder={MILESTONE.fieldTitleHint}
          maxLength={MILESTONE_TITLE_MAX}
          showCounter
          error={tried && !titleOk ? MILESTONE.fieldTitleNeeded : null}
          testID="milestone-title"
        />
        <DateField
          label={MILESTONE.fieldDate}
          initial={initial?.planned_date ?? null}
          onChange={setDate}
          error={dateError}
          testID="milestone-date"
        />
        <TextField
          label={MILESTONE.fieldCondition}
          value={condition}
          onChangeText={setCondition}
          placeholder={MILESTONE.fieldConditionHint}
          multiline
          maxLength={MILESTONE_CONDITION_MAX}
          showCounter
          testID="milestone-condition"
        />
        <TextField
          label={MILESTONE.fieldAmount}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          helper={MILESTONE.fieldAmountHelp}
          error={tried && !amountOk ? MILESTONE.fieldAmountError : null}
          testID="milestone-amount"
        />
      </View>
    </BottomSheet>
  );
}

/** "12 December 2026" for a test or a label elsewhere. */
export { dateInWords };

const styles = StyleSheet.create({
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums', 'lining-nums'], flexShrink: 0 },
  date: { gap: space[8] },
  dateRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  dateDay: { flexGrow: 1, flexBasis: space[64], minWidth: space[64] },
  dateMonth: { flexGrow: 2, flexBasis: space[80] + space[48], minWidth: space[80] + space[48] },
  dateYear: { flexGrow: 1, flexBasis: space[80], minWidth: space[80] },
  section: { gap: space[8], marginTop: space[16] },
  card: {
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  row: { gap: space[2], paddingVertical: space[12], paddingHorizontal: space[16] },
  rowEdge: { borderTopWidth: size.hairline, borderTopColor: color.borderSubtle },
  amountRow: { flexDirection: 'row', gap: space[12], marginTop: space[4] },
  body: { gap: space[16] },
  foot: { gap: space[8] },
});
