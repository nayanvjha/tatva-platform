import { BOQ_DISCLAIMER, RATE_DEFAULT_CITY, RateCardList, type PlanScene } from '@tatva/contracts';
import {
  BAND_COPY,
  ESTIMATE_COPY,
  estimateView,
  newestCard,
  todayInIndia,
  viewBands,
  type EstimateLine,
  type RatesInput,
  type TradeGroup,
  type ViewBands,
} from '@tatva/design';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, ApiError } from '@/lib/api';
import { space } from '@/theme';
import { Banner } from '../States';
import { Text } from '../Text';

/**
 * The phone's rate read (the web's `readRates`): `GET /rate-cards?city=` answers 404 unless
 * `features.plan_estimates` and `features.plan_estimates_display` are both on (the second waits for
 * the publisher's written permission, D-DS-071); a 404 keeps the "Rupee estimates arrive once rate
 * data is approved" line. Any other failure shows that ranges could not be loaded. The bands are
 * worked out on the phone from the card (`viewBands`), as on the web.
 */
export async function readPhoneRates(now: () => Date = () => new Date()): Promise<RatesInput> {
  try {
    const list = await api.request(`/rate-cards?city=${encodeURIComponent(RATE_DEFAULT_CITY)}`, {
      schema: RateCardList,
    });
    const card = newestCard(list.data);
    return card ? { state: 'ready', card, today: todayInIndia(now()) } : { state: 'off' };
  } catch (e) {
    return e instanceof ApiError && e.status === 404 ? { state: 'off' } : { state: 'error' };
  }
}

function Line({ line, bands }: { line: EstimateLine; bands: ViewBands }) {
  const band = bands.state === 'ready' ? bands.bands[line.id] : undefined;
  const noRate = bands.state === 'ready' && !band && bands.not_covered.has(line.id);
  return (
    <View style={styles.line} accessible>
      <Text variant="body">{`${line.where}${line.level ? `, ${line.level}` : ''}: ${line.item}`}</Text>
      <Text variant="small" tone="secondary">
        {`${line.quantity_text} ${line.unit_label}. ${line.label}`}
      </Text>
      {line.caution ? (
        <Text variant="caption" tone="danger">
          {ESTIMATE_COPY.caution}
        </Text>
      ) : null}
      {band ? (
        <View testID="estimate-band">
          <Text variant="small" accessibilityLabel={`${BAND_COPY.label} ${band.spoken}`}>
            {`${BAND_COPY.label}: ${band.range}. ${band.source}`}
          </Text>
          {band.budget_line ? (
            <Text variant="caption" tone="tertiary">
              {band.budget_line}
            </Text>
          ) : null}
          {band.measure_line ? (
            <Text variant="caption" tone="danger">
              {band.measure_line}
            </Text>
          ) : null}
        </View>
      ) : null}
      {noRate ? (
        <Text variant="caption" tone="tertiary" testID="estimate-no-rate">
          {BAND_COPY.not_covered}
        </Text>
      ) : null}
    </View>
  );
}

function Groups({
  title,
  groups,
  bands,
  empty,
}: {
  title: string;
  groups: TradeGroup[];
  bands: ViewBands;
  empty?: string;
}) {
  return (
    <View style={styles.block}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      {groups.length === 0 && empty ? (
        <Text variant="small" tone="secondary">
          {empty}
        </Text>
      ) : null}
      {groups.map((g) => (
        <View key={g.category} style={styles.group}>
          <Text variant="label">{g.title}</Text>
          {g.lines.map((l) => (
            <Line key={l.id} line={l} bands={bands} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * EC-C-01 on the phone (EC-019; 016 left the phone budget screen to 019): "What it takes to build
 * your home" for a saved plan, read only. Quantities by trade (building and interior apart) from
 * the plan itself (`estimateView`, the web's engine), facts about the home, the budget choice as an
 * assumption, rooms that could not be measured, and the four kinds of figure. Rupee ranges appear
 * only when a published rate card and the member display are on at the server; then each trade line
 * shows its range with the card's source, city and date, or "No rate yet. Ask for quotes." No
 * total of any kind, and no figure this file writes itself (every rupee string comes from
 * `viewBands`).
 */
export function PlanEstimate({ plan, rates }: { plan: PlanScene; rates?: RatesInput }) {
  const view = useMemo(() => estimateView(plan, null), [plan]);
  const [read, setRead] = useState<RatesInput | null>(rates ?? null);
  useEffect(() => {
    if (rates) return;
    let live = true;
    void readPhoneRates().then((r) => {
      if (live) setRead(r);
    });
    return () => {
      live = false;
    };
  }, [rates]);
  const bands = useMemo(() => viewBands(view, read ?? { state: 'off' }), [view, read]);

  if (view.empty)
    return (
      <Text variant="bodyLg" tone="secondary">
        {ESTIMATE_COPY.empty}
      </Text>
    );
  return (
    <View style={styles.root} testID="plan-estimate">
      <Text variant="title2" accessibilityRole="header">
        {ESTIMATE_COPY.title}
      </Text>
      {bands.state === 'ready' ? (
        <View style={styles.block}>
          <Text variant="small">{bands.under_line}</Text>
          <Text variant="caption" tone="tertiary">
            {bands.source_line}
          </Text>
          {bands.stale_line ? <Banner tone="warning" title={bands.stale_line} /> : null}
          {bands.no_rate_line ? (
            <Text variant="small" tone="secondary">
              {bands.no_rate_line}
            </Text>
          ) : null}
        </View>
      ) : bands.state === 'error' ? (
        <Banner tone="neutral" title={bands.line} />
      ) : (
        <Text variant="small" tone="secondary">
          {ESTIMATE_COPY.rupee_line}
        </Text>
      )}
      <Text variant="small" tone="secondary">
        {view.budget.line}
      </Text>
      <Groups title={ESTIMATE_COPY.building} groups={view.building} bands={bands} />
      <Groups
        title={ESTIMATE_COPY.interior}
        groups={view.interior}
        bands={bands}
        empty={ESTIMATE_COPY.interior_empty}
      />
      {view.about.length ? (
        <View style={styles.block}>
          <Text variant="title3" accessibilityRole="header">
            {ESTIMATE_COPY.about}
          </Text>
          {view.about.map((l) => (
            <Line key={l.id} line={l} bands={{ state: 'off' }} />
          ))}
        </View>
      ) : null}
      {view.unmeasured.length ? (
        <View style={styles.block}>
          <Text variant="label">{ESTIMATE_COPY.unmeasured}</Text>
          {view.unmeasured.map((u) => (
            <Text key={u.room} variant="small" tone="secondary">
              {`${u.room}: ${u.reason}`}
            </Text>
          ))}
        </View>
      ) : null}
      <View style={styles.block}>
        <Text variant="label">{ESTIMATE_COPY.words}</Text>
        {view.labels.map((l) => (
          <Text key={l.kind} variant="small" tone="secondary">
            {`${l.name}: ${
              l.kind === 'indicative' && bands.state === 'ready'
                ? BAND_COPY.label_meaning
                : l.meaning
            } ${l.kind === 'indicative' && bands.state === 'ready' ? BAND_COPY.available_now : l.availability}.`}
          </Text>
        ))}
      </View>
      {view.notes.map((n) => (
        <Text key={n} variant="caption" tone="tertiary">
          {n}
        </Text>
      ))}
      <Text variant="caption" tone="tertiary">
        {BOQ_DISCLAIMER}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space[16] },
  block: { gap: space[8] },
  group: { gap: space[8] },
  line: { gap: space[2] },
});
