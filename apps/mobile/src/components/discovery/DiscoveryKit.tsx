import type { CategoryRef, LocalityRef, ProfessionalCard as Card } from '@tatva/contracts';
import { istMonth, type PublicCheck } from '@tatva/core';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Stack } from '../Layout';
import { Text } from '../Text';
import { AreaPill } from './AreaPill';
import { AreaSheet, type AreaSheetState } from './AreaSheet';
import { ContactBar } from './ContactBar';
import { FactsSheet } from './FactsSheet';
import { FilterSheet, NO_FILTERS, type FilterCount, type Filters } from './FilterSheet';
import { OrderingSheet } from './OrderingSheet';
import { PairToggle, type PairSide } from './PairToggle';
import { ProfessionalCard, ProfessionalCardSkeleton } from './ProfessionalCard';
import { TradeMarks } from './TradeMarks';
import { VerificationRow } from './VerificationRow';

/** Seeded names (seeds 002 and 003); ids are placeholders for the gallery only. */
const ref = (name: string, i: number) => ({
  id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name,
});
export const KIT_TRADES: CategoryRef[] = [
  'Interior Designer',
  'Contractor',
  'Carpenter',
  'Architect',
  'Electrician',
  'Furniture',
  'Plumber',
  'Painter',
  'Modular',
  'Lighting',
  'Flooring',
  'False Ceiling',
].map(ref);
export const KIT_AREAS: LocalityRef[] = [
  'DLF Phase 1',
  'DLF Phase 2',
  'DLF Phase 3',
  'DLF Phase 4',
  'DLF Phase 5',
  'Golf Course Road',
  'Sector 43',
  'Sector 45',
  'Sector 49',
  'Sector 50',
].map((n, i) => ref(n, 40 + i));
export const KIT_CARD: Card = {
  id: '00000000-0000-4000-8000-000000000099',
  slug: 'sharma-interiors',
  display_name: 'Sharma Interiors',
  business_name: 'Sharma Interiors Pvt Ltd',
  primary_category: KIT_TRADES[0]!,
  categories: [KIT_TRADES[0]!, KIT_TRADES[2]!],
  localities: [KIT_AREAS[1]!, KIT_AREAS[6]!, KIT_AREAS[7]!],
  years_experience: 8,
  cover: null,
  verified_at: '2026-08-12T05:30:00.000Z',
  first_reply_median_s: 3 * 3600,
  is_sample: false,
};
export const KIT_CHECKS: PublicCheck[] = [
  {
    kind: 'gov_photo_id',
    doc_type: 'gov_photo_id',
    count: null,
    checked_at: '2026-08-12T05:30:00.000Z',
  },
  {
    kind: 'business_proof',
    doc_type: 'gst_certificate',
    count: null,
    checked_at: '2026-08-12T05:30:00.000Z',
  },
  { kind: 'references', doc_type: null, count: 2, checked_at: null },
];
const ORDERING_TEXT =
  'Professionals who match your trade and area come first.\nThen those with recent work.\nNo one pays to appear higher.';

type Sheet = 'area' | 'ordering' | 'filters' | 'facts' | null;

/** P8 phase 3.5 gallery: each part in its states, as the discover and profile sheets draw them. */
export function DiscoveryKit({ toast }: { toast: (text: string) => void }) {
  const [trade, setTrade] = useState<string | null>(KIT_TRADES[2]!.id);
  const [area, setArea] = useState<LocalityRef | null>(null);
  const [areaState, setAreaState] = useState<AreaSheetState>('ready');
  const [orderingText, setOrderingText] = useState<string | null>(ORDERING_TEXT);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [count, setCount] = useState<FilterCount>({ state: 'ready', total: 24 });
  const [factsState, setFactsState] = useState<'ready' | 'loading' | 'failed'>('ready');
  const [side, setSide] = useState<PairSide>('after');
  const [sheet, setSheet] = useState<Sheet>(null);
  const press = () => toast('Pressed');
  const close = () => setSheet(null);

  return (
    <Stack gap={16}>
      <Text variant="eyebrow" tone="tertiary">
        Discovery (P8)
      </Text>
      <ProfessionalCard card={KIT_CARD} onPress={press} />
      <ProfessionalCard
        card={{ ...KIT_CARD, first_reply_median_s: null, years_experience: null }}
        variant="lead"
        onPress={press}
      />
      <ScrollView horizontal contentContainerStyle={styles.row}>
        <ProfessionalCard card={KIT_CARD} variant="compact" onPress={press} />
        <ProfessionalCardSkeleton variant="compact" />
      </ScrollView>
      <ProfessionalCardSkeleton />

      <TradeMarks trades={KIT_TRADES} selectedId={trade} onSelect={setTrade} />
      <TradeMarks trades={KIT_TRADES.slice(0, 4)} selectedId={null} onSelect={press} disabled />
      <View style={styles.row}>
        <AreaPill name={area?.name ?? null} onPress={() => setSheet('area')} />
        <AreaPill name="Sector 56" onPress={press} disabled />
      </View>

      <View style={styles.row}>
        {(['ready', 'loading', 'failed'] as const).map((s) => (
          <Button
            key={s}
            label={`Areas: ${s}`}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => {
              setAreaState(s);
              setSheet('area');
            }}
          />
        ))}
        <Button
          label="Ordering"
          variant="secondary"
          size="sm"
          fullWidth={false}
          onPress={() => {
            setOrderingText(ORDERING_TEXT);
            setSheet('ordering');
          }}
        />
        <Button
          label="Ordering: text missing"
          variant="secondary"
          size="sm"
          fullWidth={false}
          onPress={() => {
            setOrderingText(null);
            setSheet('ordering');
          }}
        />
      </View>
      <View style={styles.row}>
        {(
          [
            ['Filters: count', { state: 'ready', total: 24 }],
            ['counting', { state: 'counting' }],
            ['zero', { state: 'ready', total: 0 }],
            ['count failed', { state: 'failed' }],
            ['offline', { state: 'offline' }],
          ] as const
        ).map(([label, c]) => (
          <Button
            key={label}
            label={label}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => {
              setCount(c);
              setSheet('filters');
            }}
          />
        ))}
      </View>

      <VerificationRow
        checks={KIT_CHECKS}
        verifiedAt={KIT_CARD.verified_at}
        onPress={() => setSheet('facts')}
      />
      <View style={styles.row}>
        {(['ready', 'loading', 'failed'] as const).map((s) => (
          <Button
            key={s}
            label={`Facts: ${s}`}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => {
              setFactsState(s);
              setSheet('facts');
            }}
          />
        ))}
      </View>
      <PairToggle value={side} onChange={setSide} />

      <View style={styles.frame}>
        <ContactBar firstName="Sharma" onMessage={press} />
        <ContactBar firstName="Sharma" state="offline" onMessage={press} />
        <ContactBar firstName="Sharma" state="restricted" onMessage={press} />
      </View>

      <AreaSheet
        visible={sheet === 'area'}
        onClose={close}
        areas={KIT_AREAS}
        selectedId={area?.id ?? null}
        onChoose={setArea}
        state={areaState}
        onRetry={() => setAreaState('ready')}
        noSavedArea
      />
      <OrderingSheet visible={sheet === 'ordering'} onClose={close} text={orderingText} />
      <FilterSheet
        visible={sheet === 'filters'}
        onClose={close}
        trades={KIT_TRADES}
        areas={KIT_AREAS}
        draft={draft}
        onChange={setDraft}
        count={count}
        onApply={close}
      />
      <FactsSheet
        visible={sheet === 'facts'}
        onClose={close}
        firstName="Sharma"
        checks={KIT_CHECKS}
        verifiedAt={KIT_CARD.verified_at}
        verifiedMonth={istMonth(KIT_CARD.verified_at)}
        state={factsState}
        onOrdering={() => {
          setOrderingText(ORDERING_TEXT);
          setSheet('ordering');
        }}
        onHowItWorks={press}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  frame: { borderWidth: size.hairline, borderColor: color.borderSubtle },
});
