import {
  QUOTATION_UNIT_LABEL,
  QuotationUnit,
  lineAmountPaise,
  quotationTotals,
  type ClientBriefBody,
  type ClientUpdateBody,
  type QuotationBody,
  type QuotationLine,
} from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox, Radio } from '@/components/Choice';
import { FilterChip } from '@/components/Display';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { paiseFrom, qtyFrom, rupees } from '@/lib/pro-tools';
import { color, size, space } from '@/theme';
import { BRIEF_FIELDS, BRIEF_HINT, QUOTE } from './copy';

/** The eight brief sections, each editable; list sections are one item per line (67.1). */
export function BriefEditor({
  body,
  onChange,
}: {
  body: ClientBriefBody;
  onChange: (b: ClientBriefBody) => void;
}) {
  const s = body.sections;
  const [raw, setRaw] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      BRIEF_FIELDS.map(({ key }) => {
        const v = s[key];
        return [key, Array.isArray(v) ? v.join('\n') : v];
      }),
    ),
  );
  return (
    <View style={styles.stack}>
      {BRIEF_FIELDS.map(({ key, title, list }) => (
        <TextField
          key={key}
          testID={`brief-field-${key}`}
          label={title}
          helper={
            key === 'budget_as_stated' ? BRIEF_HINT.budget : list ? BRIEF_HINT.list : undefined
          }
          value={raw[key] ?? ''}
          multiline
          onChangeText={(t: string) => {
            setRaw((r) => ({ ...r, [key]: t }));
            onChange({
              sections: {
                ...s,
                [key]: list
                  ? t
                      .split('\n')
                      .map((l) => l.trim())
                      .filter(Boolean)
                      .slice(0, key === 'open_questions' ? 8 : 12)
                  : t,
              },
            });
          }}
        />
      ))}
    </View>
  );
}

export function UpdateEditor({
  body,
  onChange,
}: {
  body: ClientUpdateBody;
  onChange: (b: ClientUpdateBody) => void;
}) {
  return (
    <TextField
      testID="update-text"
      label="Update"
      value={body.text}
      multiline
      maxLength={4000}
      showCounter
      onChangeText={(t: string) => onChange({ text: t })}
    />
  );
}

const UNITS = QuotationUnit.options;

/** One line: description, unit, and the professional's quantity and rate (67.2, compact two rows). */
function LineEditor({
  line,
  index,
  onChange,
  onRemove,
}: {
  line: QuotationLine;
  index: number;
  onChange: (l: QuotationLine) => void;
  onRemove: () => void;
}) {
  const [qty, setQty] = useState(line.qty === null ? '' : String(line.qty));
  const [rate, setRate] = useState(line.rate_paise === null ? '' : String(line.rate_paise / 100));
  const amount = lineAmountPaise(line);
  return (
    <View style={styles.line} accessibilityLabel={`Line ${index + 1}, ${line.description}`}>
      <TextField
        testID={`line-desc-${index}`}
        label={QUOTE.lineName}
        value={line.description}
        onChangeText={(t: string) => onChange({ ...line, description: t })}
      />
      <View style={styles.chips}>
        {UNITS.map((u) => (
          <FilterChip
            key={u}
            single
            label={QUOTATION_UNIT_LABEL[u]}
            selected={line.unit === u}
            onPress={() => onChange({ ...line, unit: u })}
          />
        ))}
      </View>
      {line.to_be_confirmed ? null : (
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField
              testID={`line-qty-${index}`}
              label={QUOTE.qty}
              placeholder={QUOTE.qty}
              keyboardType="decimal-pad"
              value={qty}
              onChangeText={(t: string) => {
                setQty(t);
                onChange({ ...line, qty: t.trim() ? qtyFrom(t) : null });
              }}
            />
          </View>
          <View style={styles.flex}>
            <TextField
              testID={`line-rate-${index}`}
              label={QUOTE.rate}
              placeholder="Rate"
              keyboardType="decimal-pad"
              value={rate}
              onChangeText={(t: string) => {
                setRate(t);
                onChange({ ...line, rate_paise: t.trim() ? paiseFrom(t) : null });
              }}
            />
          </View>
        </View>
      )}
      <Text
        variant="small"
        tone={amount === null ? 'tertiary' : 'primary'}
        testID={`line-amount-${index}`}
      >
        {`${QUOTE.amount}: ${amount === null ? QUOTE.amountEmpty : rupees(amount)}`}
      </Text>
      <Checkbox
        label={QUOTE.tbc}
        checked={line.to_be_confirmed}
        onChange={(v) => onChange({ ...line, to_be_confirmed: v })}
      />
      <Button
        label={QUOTE.removeLine}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        onPress={onRemove}
      />
    </View>
  );
}

/** The quotation: lines, then GST, notes and validity; totals only from the professional's figures. */
export function QuotationEditor({
  body,
  onChange,
}: {
  body: QuotationBody;
  onChange: (b: QuotationBody) => void;
}) {
  const totals = quotationTotals(body);
  const setGroup = (gi: number, lines: QuotationLine[]) =>
    onChange({
      ...body,
      groups: body.groups.map((g, i) => (i === gi ? { ...g, lines } : g)),
    });
  const [gstRate, setGstRate] = useState(
    body.gst_rate_percent === null ? '' : String(body.gst_rate_percent),
  );
  const [valid, setValid] = useState(body.valid_until ?? '');
  return (
    <View style={styles.stack}>
      <Text variant="caption" tone="tertiary">
        {QUOTE.rule}
      </Text>
      {body.groups.map((g, gi) => (
        <View key={`g-${gi}`} style={styles.stack}>
          <Text variant="label" accessibilityRole="header">
            {g.name}
          </Text>
          {g.lines.map((l, li) => (
            <LineEditor
              key={`l-${gi}-${li}`}
              line={l}
              index={li}
              onChange={(next) =>
                setGroup(
                  gi,
                  g.lines.map((x, i) => (i === li ? next : x)),
                )
              }
              onRemove={() =>
                setGroup(
                  gi,
                  g.lines.filter((_, i) => i !== li),
                )
              }
            />
          ))}
          <Button
            label={QUOTE.addLine}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() =>
              setGroup(gi, [
                ...g.lines,
                {
                  description: 'New item',
                  unit: 'nos',
                  qty: null,
                  rate_paise: null,
                  to_be_confirmed: false,
                },
              ])
            }
          />
        </View>
      ))}
      <View style={styles.summary}>
        <Text
          variant="small"
          testID="quote-subtotal"
        >{`${QUOTE.subtotal}: ${rupees(totals.subtotal_paise)}`}</Text>
        {totals.unpriced_lines > 0 ? (
          <Text variant="small" tone="secondary">
            {QUOTE.unpriced(totals.unpriced_lines)}
          </Text>
        ) : null}
        <Text variant="label">{QUOTE.gst}</Text>
        <Radio
          label={QUOTE.exclusive}
          selected={body.gst_mode === 'exclusive'}
          onSelect={() => onChange({ ...body, gst_mode: 'exclusive' })}
        />
        <Radio
          label={QUOTE.inclusive}
          selected={body.gst_mode === 'inclusive'}
          onSelect={() => onChange({ ...body, gst_mode: 'inclusive' })}
        />
        {body.gst_mode ? (
          <TextField
            testID="quote-gst-rate"
            label={QUOTE.gstRate}
            keyboardType="decimal-pad"
            value={gstRate}
            onChangeText={(t: string) => {
              setGstRate(t);
              const n = Number(t);
              onChange({
                ...body,
                gst_rate_percent: t.trim() && Number.isFinite(n) && n >= 0 && n <= 28 ? n : null,
              });
            }}
          />
        ) : null}
        <Text variant="label" testID="quote-total">
          {totals.priced_lines > 0
            ? `${QUOTE.total}: ${rupees(totals.total_paise)}`
            : QUOTE.totalEmpty}
        </Text>
      </View>
      {(['inclusions', 'exclusions', 'terms'] as const).map((k) => (
        <TextField
          key={k}
          label={
            k === 'inclusions'
              ? QUOTE.inclusions
              : k === 'exclusions'
                ? QUOTE.exclusions
                : QUOTE.terms
          }
          helper={QUOTE.writtenByYou}
          multiline
          value={body[k]}
          onChangeText={(t: string) => onChange({ ...body, [k]: t })}
        />
      ))}
      <TextField
        testID="quote-valid-until"
        label={QUOTE.validUntil}
        helper={QUOTE.validHint}
        value={valid}
        onChangeText={(t: string) => {
          setValid(t);
          onChange({
            ...body,
            valid_until: /^\d{4}-\d{2}-\d{2}$/.test(t.trim()) ? t.trim() : null,
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space[12] },
  line: {
    gap: space[8],
    paddingVertical: space[12],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  row: { flexDirection: 'row', gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[4] },
  summary: { gap: space[8], paddingTop: space[16] },
  flex: { flex: 1 },
});
