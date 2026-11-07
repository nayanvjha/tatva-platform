import {
  QUOTATION_UNIT_LABEL,
  lineAmountPaise,
  type ClientBriefBody,
  type ClientUpdateBody,
  type QuotationBody,
  type QuotationTotals,
} from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { formatDay } from '@/lib/dates';
import { rupees } from '@/lib/pro-tools';
import { color, size, space } from '@/theme';
import { BRIEF_FIELDS, DOC_CARD, QUOTE } from './copy';

/**
 * A document read-only, as the client sees it (67.4 viewer; the review frame shows the same view).
 * Every figure here is the professional's: totals come from `quotationTotals` (D-TB-105).
 */
export function DocumentView(
  props:
    | { tool: 'client_brief'; body: ClientBriefBody }
    | { tool: 'quotation'; body: QuotationBody; totals: QuotationTotals }
    | { tool: 'client_update'; body: ClientUpdateBody },
) {
  if (props.tool === 'client_update') {
    return (
      <Text variant="body" testID="document-view">
        {props.body.text}
      </Text>
    );
  }
  if (props.tool === 'client_brief') {
    const s = props.body.sections;
    return (
      <View style={styles.stack} testID="document-view">
        {BRIEF_FIELDS.map(({ key, title }) => {
          const value = s[key];
          const lines = Array.isArray(value) ? value : [value];
          const shown =
            key === 'budget_as_stated' && !String(value).trim()
              ? [DOC_CARD.budgetNotStated]
              : lines;
          if (shown.every((l) => !String(l).trim())) return null;
          return (
            <View key={key} style={styles.section}>
              <Text variant="caption" tone="tertiary" accessibilityRole="header">
                {title.toUpperCase()}
              </Text>
              {shown.map((l, i) => (
                <Text key={`${key}-${i}`} variant="small">
                  {Array.isArray(value) ? `• ${l}` : l}
                </Text>
              ))}
            </View>
          );
        })}
      </View>
    );
  }
  const { body, totals } = props;
  const tbc = body.groups.flatMap((g) => g.lines.filter((l) => l.to_be_confirmed));
  return (
    <View style={styles.stack} testID="document-view">
      {body.groups.map((g, gi) => (
        <View key={`${g.name}-${gi}`} style={styles.section}>
          <Text variant="label">{g.name}</Text>
          {g.lines
            .filter((l) => !l.to_be_confirmed)
            .map((l, li) => {
              const amount = lineAmountPaise(l);
              return (
                <View key={`${gi}-${li}`} style={styles.line}>
                  <View style={styles.flex}>
                    <Text variant="small">{l.description}</Text>
                    <Text variant="caption" tone="tertiary">
                      {`${l.qty ?? '-'} ${QUOTATION_UNIT_LABEL[l.unit]} x ${
                        l.rate_paise === null ? '-' : rupees(l.rate_paise)
                      }`}
                    </Text>
                  </View>
                  <Text variant="small">{amount === null ? '-' : rupees(amount)}</Text>
                </View>
              );
            })}
        </View>
      ))}
      {tbc.length ? (
        <View style={styles.section}>
          <Text variant="caption" tone="tertiary">
            {DOC_CARD.notPriced.toUpperCase()}
          </Text>
          {tbc.map((l, i) => (
            <Text key={`tbc-${i}`} variant="small">{`• ${l.description}`}</Text>
          ))}
        </View>
      ) : null}
      <View style={styles.totals}>
        <Row label={QUOTE.subtotal} value={rupees(totals.subtotal_paise)} />
        {totals.gst_paise !== null ? (
          body.gst_mode === 'inclusive' ? (
            <Text variant="caption" tone="secondary">
              {QUOTE.gstIncluded(rupees(totals.gst_paise))}
            </Text>
          ) : (
            <Row
              label={`${QUOTE.gst} ${body.gst_rate_percent ?? ''}%`}
              value={rupees(totals.gst_paise)}
            />
          )
        ) : null}
        <Row label={QUOTE.total} value={rupees(totals.total_paise)} strong />
      </View>
      {(
        [
          [QUOTE.inclusions, body.inclusions],
          [QUOTE.exclusions, body.exclusions],
          [QUOTE.terms, body.terms],
        ] as [string, string][]
      )
        .filter(([, v]) => v.trim())
        .map(([k, v]) => (
          <View key={k} style={styles.section}>
            <Text variant="caption" tone="tertiary">
              {k.toUpperCase()}
            </Text>
            <Text variant="small">{v}</Text>
          </View>
        ))}
      {body.valid_until ? (
        <Text variant="small">
          {DOC_CARD.validUntil(formatDay(`${body.valid_until}T00:00:00.000Z`))}
        </Text>
      ) : null}
      <Text variant="caption" tone="tertiary">
        {DOC_CARD.footer}
      </Text>
    </View>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.line}>
      <Text variant={strong ? 'label' : 'small'} style={styles.flex}>
        {label}
      </Text>
      <Text variant={strong ? 'label' : 'small'}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space[16] },
  section: { gap: space[4] },
  line: {
    flexDirection: 'row',
    gap: space[8],
    alignItems: 'flex-start',
    paddingVertical: space[4],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  totals: { gap: space[4] },
  flex: { flex: 1 },
});
