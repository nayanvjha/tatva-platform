import type { IdeasSearchFilters, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { Clock, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, NetworkError } from '@/lib/api';
import { ideasApi, ideasSearchSession, recentSearches, searchRefusal } from '@/lib/ideas';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { FilterChips } from '../canvas/FilterChips';
import { ListRow } from '../Display';
import { FieldMessage } from '../FieldMessage';
import { IconButton } from '../IconButton';
import { SearchField } from '../SearchField';
import { useOffline } from '../States';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { track } from '@/lib/analytics';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];

/**
 * C-03 focus page (MB-5, prompt 06 section 9; tatva-canvas `fpage()`): the search field with
 * Cancel, "Recent searches" (this session, six at most, each removable) and Rooms and Styles
 * suggestion chips. The keyboard search key submits; no bronze button is drawn here. The text
 * travels only in a POST body; the search is kept for the session and C-01 shows the results with
 * what the server understood as removable chips. A suggestion chip applies at once: with valid
 * text it narrows that search, without text it is a filters-only search C-01 reads from the feed.
 * Filters live in the "Filter ideas" sheet on C-01. Offline: field, recents and chips disabled
 * with "Connect to search." The answer to the submit is handed to C-01 with the search, so the
 * results page shows it without asking again (A2 T-E12). A long number is refused as an error
 * with an icon (T-E10); a 429 says to wait a minute (T-E06).
 */
export function SearchScreen() {
  const start = ideasSearchSession.get();
  const offline = useOffline();
  const [q, setQ] = useState(start?.q ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState<'failed' | 'rate_limited' | null>(null);
  const [styles, setStyles] = useState<Style[]>([]);
  const [recent, setRecent] = useState<readonly string[]>(recentSearches.list());

  useEffect(() => recentSearches.subscribe(setRecent), []);
  useEffect(() => {
    ideasApi.styles().then(
      (r) => setStyles(r.data),
      () => setStyles([]),
    );
  }, []);

  const refusal = q.trim().length === 0 ? null : searchRefusal(q);
  const valid = q.trim().length > 0 && refusal === null;

  /** Sends the text (with any filters) and returns to C-01 with the search kept. */
  const submit = (text: string, filters: IdeasSearchFilters, labels = start?.labels) => {
    if (submitting || offline) return;
    setSubmitting(true);
    setFailed(null);
    void ideasApi.search(text, filters).then(
      (r) => {
        // MB-7 (21/12 M-02): counts only, never the text.
        track(
          'ideas_search_submitted',
          { chip_count: r.meta.interpreted.length, text_length: text.trim().length },
          'C-03',
        );
        recentSearches.add(text);
        ideasSearchSession.set(
          {
            q: text,
            filters,
            chips: r.meta.interpreted,
            residual: r.meta.residual,
            labels,
          },
          r,
        );
        setSubmitting(false);
        router.back();
      },
      (err: unknown) => {
        setSubmitting(false);
        if (err instanceof NetworkError) return;
        setFailed(
          err instanceof ApiError && err.code === 'RATE_LIMITED' ? 'rate_limited' : 'failed',
        );
      },
    );
  };

  const onSubmit = () => {
    if (valid) submit(q, start?.filters ?? {});
  };

  /** A Rooms or Styles suggestion: narrows valid text, else applies as a filters-only search. */
  const suggest = (picked: IdeasSearchFilters, names: Record<string, string>) => {
    // The chip joins the filters already chosen in the sheet (a room or style replaces its kind).
    const filters = { ...start?.filters, ...picked };
    const labels = { ...start?.labels, ...names };
    if (valid) {
      submit(q, filters, labels);
      return;
    }
    ideasSearchSession.set({ q: '', filters, chips: [], residual: '', labels });
    router.back();
  };

  const message =
    refusal === 'too_short'
      ? IDEAS.tooShort
      : refusal === 'too_long'
        ? IDEAS.tooLong
        : failed === 'rate_limited'
          ? IDEAS.rateLimited
          : failed === 'failed'
            ? IDEAS.searchFailed
            : undefined;

  return (
    <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
      <View style={s.head}>
        <View style={s.field}>
          <SearchField
            value={q}
            onChangeText={(v) => {
              setQ(v);
              setFailed(null);
            }}
            label={IDEAS.searchLabel}
            placeholder={IDEAS.searchPlaceholder}
            autoFocus
            maxLength={100}
            searching={submitting}
            disabled={offline}
            disabledReason={offline ? IDEAS.searchOfflineShort : undefined}
            caption={refusal === 'digits' ? undefined : message}
            onSubmit={onSubmit}
          />
          {refusal === 'digits' && !offline ? (
            <View style={s.error}>
              <FieldMessage message={IDEAS.refusedDigits} />
            </View>
          ) : null}
        </View>
        <Button
          label={IDEAS.cancel}
          variant="tertiary"
          fullWidth={false}
          onPress={() => router.back()}
        />
      </View>
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        {recent.length > 0 ? (
          <View style={s.group}>
            <Text variant="eyebrow" tone="secondary">
              {IDEAS.recentTitle}
            </Text>
            <View>
              {recent.map((r) => (
                <ListRow
                  key={r}
                  icon={Clock}
                  title={r}
                  dense
                  disabled={offline}
                  onPress={() => {
                    setQ(r);
                    submit(r, start?.filters ?? {});
                  }}
                  trailing={
                    <IconButton
                      icon={X}
                      label={IDEAS.removeRecent(r)}
                      iconSize={size.iconMd}
                      disabled={offline}
                      onPress={() => recentSearches.remove(r)}
                    />
                  }
                />
              ))}
            </View>
            <View style={s.start}>
              <Button
                label={IDEAS.clearRecent}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                disabled={offline}
                onPress={() => recentSearches.clear()}
              />
            </View>
          </View>
        ) : null}
        <View style={s.group}>
          <Text variant="eyebrow" tone="secondary">
            {IDEAS.focusRooms}
          </Text>
          <FilterChips
            variant="room"
            wrap
            disabled={offline}
            chips={ROOMS.map((r) => ({ id: r, label: ROOM_LABEL[r] }))}
            selected={[]}
            onToggle={(id) => suggest({ room: [id as RoomType] }, {})}
          />
        </View>
        {styles.length > 0 ? (
          <View style={s.group}>
            <Text variant="eyebrow" tone="secondary">
              {IDEAS.focusStyles}
            </Text>
            <FilterChips
              variant="style"
              wrap
              disabled={offline}
              chips={styles.map((st) => ({ id: st.slug, label: st.name }))}
              selected={[]}
              onToggle={(id) => {
                const name = styles.find((st) => st.slug === id)?.name ?? id;
                suggest({ style: [id] }, { [`style:${id}`]: name });
              }}
            />
          </View>
        ) : null}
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
    paddingHorizontal: size.gutter,
    paddingTop: space[8],
  },
  field: { flex: 1 },
  error: { marginTop: space[8] },
  body: {
    paddingHorizontal: size.gutter,
    paddingTop: space[16],
    paddingBottom: space[24],
    gap: space[24],
  },
  group: { gap: space[12] },
  start: { alignItems: 'flex-start' },
});
