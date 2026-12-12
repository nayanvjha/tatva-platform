import {
  estimateLineAmount,
  type Estimate,
  type EstimateLine,
  type EstimateLineInput,
  type EstimateTotals,
  type GstMode,
  type Project,
  type ProjectSummary,
} from '@tatva/contracts';
import { Icon, type IconName } from '@tatva/icons/native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { ApprovalFacts } from '@/components/ApprovalFacts';
import { Button } from '@/components/Button';
import { StatusPill } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { firstOf, groupByRoom, inr, quantityText, shortDay, specText } from '@/lib/project-record';
import { color, radius, size, space, type Tone } from '@/theme';
import { ESTIMATE, FIXED_LINE, HEAD, PILL } from './copy';

/**
 * The local sheet parts of tatva-project-record.html (spec notes "Kit"), built once for every PR-1 screen:
 * x-head (ProjectHead), x-room and x-lines (RoomGroups, LineRow), x-totals (TotalsBand), x-terms
 * (TermsBox), x-fixed (FixedLine), x-reason (ReasonQuote), x-proj (ProjectRow) and the accept sheet.
 * Tokens only. Amounts never wrap; labels wrap (360 fit, PR-02 and PR-11).
 */

export type PillKind =
  | 'toReview'
  | 'active'
  | 'change'
  | 'cancelled'
  | 'closed'
  | 'handover'
  | 'waiting'
  | 'draft'
  | 'changesAsked'
  | 'proposed'
  | 'accepted';

const PILLS: Record<PillKind, { tone: Tone; icon: IconName }> = {
  toReview: { tone: 'info', icon: 'file-edit' },
  active: { tone: 'success', icon: 'status-success' },
  change: { tone: 'warning', icon: 'file-edit' },
  cancelled: { tone: 'neutral', icon: 'status-blocked' },
  closed: { tone: 'neutral', icon: 'status-blocked' },
  handover: { tone: 'info', icon: 'status-pending' },
  waiting: { tone: 'neutral', icon: 'status-pending' },
  draft: { tone: 'neutral', icon: 'edit' },
  changesAsked: { tone: 'danger', icon: 'file-missing' },
  proposed: { tone: 'neutral', icon: 'status-pending' },
  accepted: { tone: 'success', icon: 'status-success' },
};

export function RecordPill({ kind, first = '' }: { kind: PillKind; first?: string }) {
  const p = PILLS[kind];
  const label = kind === 'waiting' ? PILL.waiting(first) : PILL[kind];
  return <StatusPill tone={p.tone} icon={p.icon} label={label} />;
}

/** The pill for a full project, from the viewer's side (sheet `P`). */
export function projectPill(p: Project): PillKind {
  if (p.status === 'cancelled') return 'cancelled';
  if (p.status === 'closed') return 'closed';
  if (p.status === 'handover') return 'handover';
  if (p.needs_me.includes('review_change')) return 'change';
  if (p.needs_me.includes('review_estimate')) return 'toReview';
  if (p.my_side === 'professional') {
    const cur = p.current_estimate;
    if (p.status === 'proposed') {
      if (cur?.status === 'sent') return 'waiting';
      if (cur?.status === 'declined') return 'changesAsked';
      if (cur?.status === 'draft' && cur.version > 1) return 'changesAsked';
      return 'draft';
    }
    if (cur?.status === 'sent') return 'waiting';
  }
  return p.status === 'active' ? 'active' : 'proposed';
}

/** The pill for a list row (PR-13, PR-14); the summary carries no estimate status (D-PR1-44). */
export function summaryPill(s: ProjectSummary): PillKind {
  if (s.status === 'cancelled') return 'cancelled';
  if (s.status === 'closed') return 'closed';
  if (s.status === 'handover') return 'handover';
  if (s.needs_me.includes('review_change')) return 'change';
  if (s.needs_me.includes('review_estimate')) return 'toReview';
  if (s.needs_me.includes('send_estimate')) return 'draft';
  if (s.my_side === 'professional' && s.status === 'proposed') return 'waiting';
  return s.status === 'active' ? 'active' : 'proposed';
}

/** x-head: title, who it is with, the status pill and one caption. */
export function ProjectHead({
  title,
  seat,
  name,
  pill,
  first,
  meta,
}: {
  title: string;
  seat: 'homeowner' | 'professional';
  /** The professional (homeowner seat) or the client (professional seat). */
  name: string;
  pill: PillKind;
  first?: string;
  meta?: string | null;
}) {
  return (
    <View style={styles.head} testID="record-head">
      <Text variant="title2" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="small" tone="secondary">
        {seat === 'homeowner' ? HEAD.withPro(name) : HEAD.forClient(name)}
      </Text>
      <View style={styles.headRow}>
        <RecordPill kind={pill} first={first ?? firstOf(name)} />
        {meta ? (
          <Text variant="caption" tone="secondary">
            {meta}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** x-room: the room name in eyebrow caps and the line count. */
export function RoomHeading({ room, count }: { room: string; count?: number }) {
  return (
    <View style={styles.room}>
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header" style={styles.flex}>
        {room}
      </Text>
      {count !== undefined ? (
        <Text variant="caption" tone="tertiary">
          {ESTIMATE.lines(count)}
        </Text>
      ) : null}
    </View>
  );
}

type AnyLine = EstimateLine | (EstimateLineInput & { amount_paise?: number });

/** x-line: label, amount (right, never wraps), quantity at rate, then the spec. */
export function LineRow({
  line,
  oldAmount,
  oldCaption,
  struck = false,
  error,
  editable = false,
  onPress,
  first = false,
  testID,
}: {
  line: AnyLine;
  oldAmount?: number;
  oldCaption?: string | null;
  struck?: boolean;
  error?: string | null;
  editable?: boolean;
  onPress?: () => void;
  first?: boolean;
  testID?: string;
}) {
  const amount = line.amount_paise ?? estimateLineAmount(line);
  const priced = line.rate_paise > 0;
  const spec = specText(line.spec);
  const body = (
    <>
      <View style={styles.lineTop}>
        <Text variant="label" style={[styles.lineLabel, struck && styles.struck]}>
          {line.label}
        </Text>
        <View style={styles.amount}>
          {oldAmount !== undefined ? (
            <Text variant="caption" tone="tertiary" style={styles.struck} numberOfLines={1}>
              {inr(oldAmount)}
            </Text>
          ) : null}
          {priced ? (
            <Text
              variant="body"
              numberOfLines={1}
              style={[styles.tabular, struck && styles.struck]}
              testID="line-amount"
            >
              {inr(amount)}
            </Text>
          ) : (
            <Text variant="caption" tone="secondary" numberOfLines={1} testID="line-amount">
              {ESTIMATE.noRate}
            </Text>
          )}
        </View>
        {editable ? (
          <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
        ) : null}
      </View>
      <Text variant="caption" tone="secondary">
        {quantityText(line)}
        {priced ? ESTIMATE.at(inr(line.rate_paise)) : ''}
        {oldCaption ? ` (${oldCaption})` : ''}
      </Text>
      {spec ? (
        <Text variant="caption" tone="secondary">
          {spec}
        </Text>
      ) : null}
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}
    </>
  );
  const rowStyle = [styles.line, !first && styles.lineEdge, !!error && styles.lineError];
  if (onPress)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={line.label}
        onPress={onPress}
        style={({ pressed }) => [...rowStyle, pressed && styles.pressed]}
        testID={testID}
      >
        {body}
      </Pressable>
    );
  return (
    <View style={rowStyle} testID={testID}>
      {body}
    </View>
  );
}

/** x-lines: a card of rows. */
export function LinesCard({ children }: { children: ReactNode }) {
  return <View style={styles.lines}>{children}</View>;
}

/** Lines grouped by room, as the estimate and the editor draw them. */
export function RoomGroups<T extends AnyLine>({
  lines,
  errorFor,
  onPressLine,
}: {
  lines: readonly T[];
  errorFor?: (line: T, index: number) => string | null;
  onPressLine?: (line: T, index: number) => void;
}) {
  const indexed = lines.map((l, i) => ({ ...l, room: l.room, __i: i }));
  return (
    <View>
      {groupByRoom(indexed, ESTIMATE.wholeJob).map((g) => (
        <View key={g.room}>
          <RoomHeading room={g.room} count={g.lines.length} />
          <LinesCard>
            {g.lines.map((l, j) => {
              const line = lines[l.__i]!;
              return (
                <LineRow
                  key={`${l.__i}-${line.label}`}
                  first={j === 0}
                  line={line}
                  editable={!!onPressLine}
                  error={errorFor?.(line, l.__i) ?? null}
                  onPress={onPressLine ? () => onPressLine(line, l.__i) : undefined}
                  testID={`line-${l.__i + 1}`}
                />
              );
            })}
          </LinesCard>
        </View>
      ))}
    </View>
  );
}

const gstRate = (r: number) => String(Number(r.toFixed(2)));

/** x-totals: subtotal, GST (only when set) and the total in a brand-subtle band. */
export function TotalsBand({
  totals,
  gst,
  by,
  label = ESTIMATE.total,
}: {
  totals: EstimateTotals;
  gst: { gst_mode: GstMode | null; gst_rate_percent: number | null };
  by: string;
  label?: string;
}) {
  const set = gst.gst_mode !== null && gst.gst_rate_percent !== null && totals.gst_paise !== null;
  return (
    <View style={styles.totals} accessibilityLabel="Estimate totals" testID="totals">
      <TotalsRow label={ESTIMATE.subtotal} value={inr(totals.subtotal_paise)} />
      {set ? (
        <TotalsRow
          label={
            gst.gst_mode === 'exclusive'
              ? ESTIMATE.gstAdded(gstRate(gst.gst_rate_percent!), by)
              : ESTIMATE.gstIncluded(gstRate(gst.gst_rate_percent!), by)
          }
          value={inr(totals.gst_paise!)}
        />
      ) : (
        <TotalsRow label={ESTIMATE.gstNone} value={ESTIMATE.gstNotAdded} />
      )}
      <TotalsRow label={label} value={inr(totals.total_paise)} total />
    </View>
  );
}

export function TotalsRow({
  label,
  value,
  total = false,
}: {
  label: string;
  value: string;
  total?: boolean;
}) {
  return (
    <View style={[styles.totalsRow, total && styles.totalsRowTotal]}>
      <Text
        variant={total ? 'bodyLg' : 'small'}
        tone={total ? 'primary' : 'secondary'}
        style={styles.flex}
      >
        {label}
      </Text>
      <Text
        variant={total ? 'bodyLg' : 'small'}
        tone={total ? 'primary' : 'secondary'}
        style={styles.tabular}
        numberOfLines={1}
      >
        {value}
      </Text>
    </View>
  );
}

/** A band of rows that are not the estimate's own (PR-03 totals). */
export function TotalsBox({ children }: { children: ReactNode }) {
  return <View style={styles.totals}>{children}</View>;
}

/** x-terms: the professional's payment terms, shown before acceptance. */
export function TermsBox({ terms, by, old }: { terms: string; by?: string; old?: string }) {
  return (
    <View style={styles.terms} testID="terms">
      {by ? (
        <Text variant="caption" tone="secondary">
          {ESTIMATE.termsBy(by)}
        </Text>
      ) : null}
      {old !== undefined ? (
        <Text variant="caption" tone="tertiary" style={styles.struck}>
          {old}
        </Text>
      ) : null}
      <Text variant="body">{terms.trim() ? terms : ESTIMATE.termsNone}</Text>
    </View>
  );
}

/** x-fixed: the fixed accept line with the info icon. */
export function FixedLine({ professional, text }: { professional: string; text?: string }) {
  return (
    <View style={styles.fixed} testID="fixed-line">
      <Icon name="status-info" size={size.iconSm} color={color.textTertiary} />
      <Text variant="small" tone="secondary" style={styles.flex}>
        {text ?? FIXED_LINE(professional)}
      </Text>
    </View>
  );
}

/** x-reason: the professional's reason for a change, quoted. */
export function ReasonQuote({ label, reason }: { label: string; reason: string }) {
  return (
    <View style={styles.reason} testID="reason">
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
      <Text variant="body">{reason}</Text>
    </View>
  );
}

/** x-proj: a project row (PR-13, PR-14). */
export function ProjectRow({
  title,
  sub,
  pill,
  first,
  onPress,
}: {
  title: string;
  sub: string;
  pill: PillKind;
  first?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
      onPress={onPress}
      style={({ pressed }) => [styles.proj, pressed && styles.pressed]}
      testID="project-row"
    >
      <View style={styles.projText}>
        <Text variant="label">{title}</Text>
        <Text variant="caption" tone="secondary">
          {sub}
        </Text>
        <View style={styles.projPill}>
          <RecordPill kind={pill} first={first} />
        </View>
      </View>
      <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
    </Pressable>
  );
}

/** One skeleton project row (PR-13, PR-14 loading). */
export function ProjectRowSkeleton() {
  return (
    <View style={styles.proj} testID="project-row-skeleton">
      <View style={styles.projText}>
        <Skeleton lines={2} />
      </View>
    </View>
  );
}

/** A summary row of one version on PR-01: "Estimate, version 1", its total and when. */
export function VersionRow({
  label,
  total,
  caption,
  onPress,
  first = true,
}: {
  label: string;
  total: number;
  caption: string;
  onPress?: () => void;
  first?: boolean;
}) {
  const body = (
    <>
      <View style={styles.lineTop}>
        <Text variant="label" style={styles.lineLabel}>
          {label}
        </Text>
        <Text variant="body" numberOfLines={1} style={styles.tabular}>
          {inr(total)}
        </Text>
        {onPress ? (
          <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
        ) : null}
      </View>
      <Text variant="caption" tone="secondary">
        {caption}
      </Text>
    </>
  );
  const rowStyle = [styles.line, !first && styles.lineEdge];
  return onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${inr(total)}`}
      onPress={onPress}
      style={({ pressed }) => [...rowStyle, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  ) : (
    <View style={rowStyle}>{body}</View>
  );
}

/**
 * The accept sheet (PR-02 and PR-03): one confirm with the fixed line verbatim. The request carries the
 * version and total the homeowner saw (D-PR1-12).
 */
export function AcceptSheet({
  visible,
  title,
  body,
  professional,
  confirm,
  busy,
  error,
  children,
  approval,
  confirmA11y,
  busyLabel,
  fixedLine,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  title: string;
  body: string;
  professional: string;
  confirm: string;
  busy: boolean;
  /** W4.03: the confirm button's spoken name when it must say more than its label. */
  confirmA11y?: string;
  busyLabel?: string;
  /** W4.03: the server's fixed no-money line, shown verbatim in place of the local copy. */
  fixedLine?: string;
  error?: string | null;
  children?: ReactNode;
  /** W0.04: what the approvals record will hold, shown before the person confirms. */
  approval?: {
    subject: string;
    version: number;
    pins?: string[];
    scope?: 'commercial' | 'execution';
  };
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      dismissible={!busy}
      footer={
        <View style={styles.sheetFoot}>
          <Button
            label={confirm}
            accessibilityLabel={confirmA11y}
            loading={busy}
            loadingLabel={busyLabel ?? ESTIMATE.accepting}
            onPress={onConfirm}
            testID="accept-confirm"
          />
          <Button label={ESTIMATE.notYet} variant="secondary" disabled={busy} onPress={onClose} />
        </View>
      }
    >
      <View style={styles.sheetBody} testID="accept-sheet">
        <Text variant="body">{body}</Text>
        {children}
        {approval ? (
          <ApprovalFacts
            subject={approval.subject}
            version={approval.version}
            scope={approval.scope ?? 'commercial'}
            pins={approval.pins}
          />
        ) : null}
        <FixedLine professional={professional} text={fixedLine} />
        {error ? (
          <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** The day a version was sent, decided or created, as "7 Nov". */
export function dayOf(iso: string | null): string {
  return iso ? shortDay(iso) : '';
}

/**
 * x-stamp: the certificate-style block for an accepted estimate (PR-02, design reference 075),
 * shown once the version is agreed. A bordered, elevated block reads as a seal rather than a
 * status pill: a check mark, "Approved" in the display serif, who approved it and the day.
 * Tokens only (no new colour): the accent border and check reuse the same semantic roles the
 * rest of the screen already draws from, success for the mark, action for the frame.
 */
export function EstimateStamp({ by, day }: { by: string; day: string }) {
  return (
    <View style={styles.stamp} testID="estimate-stamp">
      <View style={styles.stampInner}>
        <View style={styles.stampMark}>
          <Icon name="check" size={size.iconMd} color={color.successText} />
          <Text variant="title1" style={styles.stampTitle}>
            {ESTIMATE.stampApproved}
          </Text>
        </View>
        <Text variant="label" style={styles.stampBy}>
          {by}
        </Text>
        <Text variant="caption" tone="secondary">
          {day}
        </Text>
      </View>
    </View>
  );
}

/** Totals of an estimate as the band takes them. */
export function totalsOf(e: Estimate): EstimateTotals {
  return { subtotal_paise: e.subtotal_paise, gst_paise: e.gst_paise, total_paise: e.total_paise };
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  head: {
    gap: space[8],
    paddingBottom: space[16],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  headRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[8] },
  room: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: space[8],
    marginTop: space[16],
    marginBottom: space[4],
  },
  lines: {
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  line: {
    gap: space[4],
    paddingVertical: space[12],
    paddingHorizontal: space[16],
  },
  lineEdge: { borderTopWidth: size.hairline, borderTopColor: color.borderSubtle },
  lineError: { backgroundColor: color.dangerBg },
  lineTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space[12] },
  lineLabel: { flex: 1, minWidth: 0 },
  amount: { alignItems: 'flex-end', flexShrink: 0 },
  tabular: { fontVariant: ['tabular-nums', 'lining-nums'], flexShrink: 0 },
  struck: { textDecorationLine: 'line-through', color: color.textTertiary },
  pressed: { backgroundColor: color.bgSunken },
  totals: {
    gap: space[4],
    padding: space[16],
    borderRadius: radius.card,
    backgroundColor: color.surfaceSelected,
    borderWidth: size.hairline,
    borderColor: color.borderSelected,
    marginTop: space[16],
  },
  totalsRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space[12] },
  totalsRowTotal: {
    paddingTop: space[8],
    marginTop: space[4],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSelected,
  },
  terms: {
    gap: space[4],
    marginTop: space[16],
    padding: space[16],
    borderRadius: radius.card,
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  stamp: {
    marginTop: space[16],
    padding: space[8],
    borderRadius: radius.card,
    borderWidth: size.indicator,
    borderColor: color.actionPrimary,
    backgroundColor: color.surfaceCard,
  },
  stampInner: {
    alignItems: 'center',
    gap: space[8],
    paddingVertical: space[24],
    paddingHorizontal: space[16],
    borderWidth: size.hairline,
    borderColor: color.actionPrimary,
    borderRadius: radius.tile,
  },
  stampMark: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  stampTitle: { color: color.textPrimary },
  stampBy: { textAlign: 'center' },
  fixed: { flexDirection: 'row', gap: space[8], alignItems: 'flex-start', marginTop: space[12] },
  reason: {
    borderLeftWidth: size.indicator,
    borderLeftColor: color.actionPrimary,
    paddingVertical: space[4],
    paddingLeft: space[12],
    marginVertical: space[12],
    gap: space[2],
  },
  proj: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingVertical: space[12],
    paddingHorizontal: space[16],
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.card,
    marginTop: space[8],
  },
  projText: { flex: 1, gap: space[2] },
  projPill: { alignSelf: 'flex-start', marginTop: space[4] },
  sheetBody: { gap: space[12] },
  sheetFoot: { gap: space[8] },
});
