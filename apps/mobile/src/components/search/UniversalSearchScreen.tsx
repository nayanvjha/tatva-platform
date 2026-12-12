import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Banner, ErrorState, Skeleton, useOffline } from '@/components/States';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { SearchField } from '@/components/SearchField';
import { Text } from '@/components/Text';
import {
  SEARCH_MIN_LENGTH,
  useUniversalSearch,
  type SearchEntityKind,
  type SearchHit,
  type SearchSection,
} from '@/lib/universal-search';
import { color, space } from '@/theme';

/**
 * Universal search (design parity 038-040): one search box over Projects, Ideas, People and
 * Collections (boards). Each group loads, empties and fails on its own, see
 * `apps/mobile/src/lib/universal-search.ts` for the fan-out and why no new backend search
 * infrastructure was needed for three of the four groups.
 */
export const SEARCH_COPY = {
  label: 'Search Tatva',
  placeholder: 'Search projects, ideas, people, boards',
  cancel: 'Cancel',
  tooShort: 'Type at least 2 characters.',
  offline: 'Connect to search.',
  prompt: 'Search your projects, saved ideas, professionals and boards.',
  empty: (kind: SearchEntityKind) => `No ${SECTION_EMPTY_NOUN[kind]} matched your search.`,
  failedTitle: "That didn't load",
  failedOffline: 'You are offline. Reconnect to see this.',
  failedGeneric: 'Something went wrong on our side.',
};

const SECTION_EMPTY_NOUN: Record<SearchEntityKind, string> = {
  projects: 'projects',
  ideas: 'ideas',
  people: 'people',
  collections: 'boards',
};

const SECTION_ICON: Record<SearchEntityKind, 'project' | 'image' | 'people' | 'dashboard'> = {
  projects: 'project',
  ideas: 'image',
  people: 'people',
  collections: 'dashboard',
};

function HitRow({ kind, hit }: { kind: SearchEntityKind; hit: SearchHit }) {
  return (
    <ListRow
      icon={SECTION_ICON[kind]}
      title={hit.title}
      supporting={hit.meta ?? undefined}
      onPress={() => router.push(hit.href as never)}
      testID={`search-hit-${kind}-${hit.id}`}
    />
  );
}

function Section({ section }: { section: SearchSection }) {
  if (section.status === 'idle') return null;
  return (
    <View style={s.group} testID={`search-section-${section.kind}`}>
      <Text variant="eyebrow" tone="secondary">
        {section.title}
      </Text>
      {section.status === 'loading' ? (
        <Skeleton preset="row" lines={2} />
      ) : section.status === 'failed' ? (
        <ErrorState
          variant="region"
          title={SEARCH_COPY.failedTitle}
          message={
            section.problem?.kind === 'offline'
              ? SEARCH_COPY.failedOffline
              : SEARCH_COPY.failedGeneric
          }
          error={section.problem}
          onRetry={section.retry}
        />
      ) : section.hits.length === 0 ? (
        <Text variant="body" tone="secondary">
          {SEARCH_COPY.empty(section.kind)}
        </Text>
      ) : (
        <View>
          {section.hits.map((hit) => (
            <HitRow key={hit.id} kind={section.kind} hit={hit} />
          ))}
        </View>
      )}
    </View>
  );
}

export function UniversalSearchScreen() {
  const offline = useOffline();
  const [q, setQ] = useState('');
  const sections = useUniversalSearch(q, offline);
  const tooShort = q.trim().length > 0 && q.trim().length < SEARCH_MIN_LENGTH;
  const started = sections.some((s) => s.status !== 'idle');

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
      <View style={s.head}>
        <View style={s.field}>
          <SearchField
            value={q}
            onChangeText={setQ}
            label={SEARCH_COPY.label}
            placeholder={SEARCH_COPY.placeholder}
            autoFocus
            maxLength={100}
            disabled={offline}
            disabledReason={offline ? SEARCH_COPY.offline : undefined}
            caption={tooShort ? SEARCH_COPY.tooShort : undefined}
          />
        </View>
        <Button
          label={SEARCH_COPY.cancel}
          variant="tertiary"
          fullWidth={false}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {offline && !started ? (
          <Banner tone="neutral" icon="offline" title={SEARCH_COPY.offline} />
        ) : null}
        {!started && !offline ? (
          <Text variant="body" tone="secondary">
            {SEARCH_COPY.prompt}
          </Text>
        ) : null}
        {sections.map((section) => (
          <Section key={section.kind} section={section} />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    paddingHorizontal: space[16],
    paddingTop: space[8],
  },
  field: { flex: 1 },
  body: {
    paddingHorizontal: space[16],
    paddingTop: space[16],
    paddingBottom: space[24],
    gap: space[24],
  },
  group: { gap: space[12] },
});
