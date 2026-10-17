import { Check, CircleCheck } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Card, StatusPill, VerifiedBadge } from '../Display';
import { Text } from '../Text';
import { VERIFICATION_COPY as C, type PillSpec } from './copy';

/** A titled section inside a phone body (x-sec): title-3, then the content 12 below. */
export function VerificationSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      <View>{children}</View>
    </View>
  );
}

/**
 * "Note from Tatva" (x-quote): a 2 pt rule on the left, the caption, then Tatva's note in
 * quotes. The note is the professional's to read; no staff name is ever shown.
 */
export function TatvaNote({ note }: { note: string }) {
  return (
    <View accessible accessibilityLabel={`${C.noteFromTatva}: ${note}`} style={styles.quote}>
      <Text variant="caption" tone="tertiary">
        {C.noteFromTatva}
      </Text>
      <Text variant="small" tone="secondary">
        {`"${note}"`}
      </Text>
    </View>
  );
}

/**
 * The P-11 status block (x-status): StatusPill, the sentence as the screen's heading (title-2),
 * then small lines and caption lines (dates are captions). Arriving from a decision notice the
 * block is the only thing that fades in; the host owns that motion.
 */
export function VerificationStatusBlock({
  pill,
  sentence,
  lines = [],
  captions = [],
}: {
  pill: PillSpec;
  sentence: string;
  lines?: string[];
  captions?: string[];
}) {
  return (
    <View style={styles.status}>
      <StatusPill tone={pill.tone} icon={pill.icon} label={pill.label} />
      <Text variant="title2" accessibilityRole="header">
        {sentence}
      </Text>
      {lines.map((l) => (
        <Text key={l} variant="small" tone="secondary">
          {l}
        </Text>
      ))}
      {captions.map((l) => (
        <Text key={l} variant="caption" tone="tertiary">
          {l}
        </Text>
      ))}
    </View>
  );
}

/**
 * One item row on P-11 (x-item): 56 minimum with hairlines, the name and one pill on the first
 * line (the name wraps before the pill does), then the reason lines in text secondary (never
 * danger), Tatva's note, and any action. `pill` absent is the plain row ("2 references added").
 */
export function VerificationItem({
  name,
  pill,
  lines = [],
  note,
  caption,
  first = false,
  children,
}: {
  name: string;
  pill?: PillSpec;
  lines?: string[];
  note?: string | null;
  caption?: string;
  /** The first row of a list draws the top hairline too. */
  first?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={[styles.item, first && styles.itemFirst]}>
      <View style={styles.itemHead}>
        <Text variant="label" style={styles.itemName}>
          {name}
        </Text>
        {pill ? <StatusPill tone={pill.tone} icon={pill.icon} label={pill.label} /> : null}
      </View>
      {lines.map((l) => (
        <Text key={l} variant="small" tone="secondary">
          {l}
        </Text>
      ))}
      {caption ? (
        <Text variant="caption" tone="tertiary">
          {caption}
        </Text>
      ) : null}
      {note ? <TatvaNote note={note} /> : null}
      {children}
    </View>
  );
}

/**
 * Fact lines (x-facts): what homeowners read, each with circle-check in bronze; `plain` is the
 * "What changes now" list with a neutral check.
 */
export function FactList({ facts, plain = false }: { facts: string[]; plain?: boolean }) {
  const Icon = plain ? Check : CircleCheck;
  return (
    <View accessibilityRole="list" style={styles.facts}>
      {facts.map((f) => (
        <View key={f} accessible accessibilityLabel={f} style={styles.fact}>
          <View style={styles.factIcon}>
            <Icon
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={plain ? color.textTertiary : color.verifiedIcon}
            />
          </View>
          <Text variant="small" tone="secondary" style={styles.factText}>
            {f}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * What homeowners see (x-public): the VerifiedBadge, the dated fact lines exactly as H-33 shows
 * them, and the "not a guarantee" caption (PENDING COUNSEL); then the line that homeowners never
 * see documents, numbers or references.
 */
export function PublicFacts({ facts }: { facts: string[] }) {
  return (
    <View style={styles.publicWrap}>
      <View style={styles.public}>
        <VerifiedBadge />
        <FactList facts={facts} />
        <Text variant="caption" tone="tertiary">
          {C.notGuarantee}
        </Text>
      </View>
      <Text variant="small" tone="secondary">
        {C.neverSee}
      </Text>
    </View>
  );
}

/**
 * The 7-day counts on P-10 (x-stats): two tiles side by side, the number in title-1 and the
 * caption under it. Before verification a compact card says when they appear.
 */
export function WeekCounts({ counts }: { counts: { views: number; enquiries: number } | null }) {
  if (!counts) {
    return (
      <Card style={styles.statsOff}>
        <Text variant="small" tone="secondary">
          {C.statsOff}
        </Text>
      </Card>
    );
  }
  const tile = (n: number, label: string) => (
    <View accessible accessibilityLabel={`${label}: ${n}`} style={styles.stat}>
      <Text variant="title1">{String(n)}</Text>
      <Text variant="caption" tone="tertiary">
        {label}
      </Text>
    </View>
  );
  return (
    <View style={styles.stats}>
      {tile(counts.views, C.statsViews)}
      {tile(counts.enquiries, C.statsEnquiries)}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[12], marginTop: space[8] },
  quote: {
    borderLeftWidth: size.indicator,
    borderLeftColor: color.borderDefault,
    paddingLeft: space[12],
    gap: space[2],
  },
  status: { gap: space[8], paddingTop: space[16], alignItems: 'flex-start' },
  item: {
    gap: space[8],
    paddingVertical: space[16],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
    minHeight: size.row,
    justifyContent: 'center',
  },
  itemFirst: { borderTopWidth: size.hairline, borderTopColor: color.borderSubtle },
  itemHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[12],
  },
  itemName: { flex: 1, minWidth: 0 },
  // Stretch: inside the x-public card (alignItems flex-start, for the badge) a shrunken list
  // gave each line's flex text zero width, so the facts vanished on the simulator (D-P7-128).
  facts: { gap: space[12], alignSelf: 'stretch' },
  fact: { flexDirection: 'row', gap: space[12] },
  factIcon: { width: space[20], paddingTop: space[4] },
  factText: { flex: 1 },
  publicWrap: { gap: space[12] },
  public: {
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.tile,
    backgroundColor: color.surfaceCard,
    padding: space[16],
    gap: space[12],
    alignItems: 'flex-start',
  },
  stats: { flexDirection: 'row', gap: space[12] },
  stat: {
    flex: 1,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.tile,
    backgroundColor: color.surfaceCard,
    padding: space[16],
    gap: space[4],
  },
  statsOff: { padding: space[16] },
});
