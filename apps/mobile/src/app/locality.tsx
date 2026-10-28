import { HomeownerProfile, LocalityList, Me, type Locality } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FieldMessage } from '@/components/FieldMessage';
import { BottomSheet, useToast } from '@/components/Overlays';
import { SearchField } from '@/components/SearchField';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { signInFlow } from '@/lib/sign-in-flow';
import { trackHomeownerPlace } from '@/lib/onboarding-events';
import { color, FONT, radius, size, space } from '@/theme';

const NOT_LISTED = 'not_listed';
const NOT_LISTED_LABEL = "My area isn't listed";
const SKELETON_WIDTHS = [36, 36, 44, 28, 28, 34, 30, 40] as const;

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

/** The name with the first match of the query in weight 500 (sheet: matched letters bold). */
function Highlighted({ name, query }: { name: string; query: string }) {
  const at = query ? name.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return <Text variant="body">{name}</Text>;
  return (
    <Text variant="body">
      {name.slice(0, at)}
      <Text variant="body" style={styles.match}>
        {name.slice(at, at + query.length)}
      </Text>
      {name.slice(at + query.length)}
    </Text>
  );
}

/** x-arow: a full-bleed locality row with a trailing radio; the selected row is soft bronze. */
function AreaRow({
  label,
  query = '',
  selected,
  disabled,
  onSelect,
}: {
  label: string;
  query?: string;
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onSelect}
      style={({ pressed }) => [
        styles.row,
        selected && styles.rowOn,
        pressed && !selected && styles.rowPressed,
      ]}
    >
      <View style={styles.rowText}>
        <Highlighted name={label} query={query} />
      </View>
      <View style={[styles.radio, selected && styles.radioOn]}>
        {selected ? <View style={styles.dot} /> : null}
      </View>
    </Pressable>
  );
}

/**
 * H-04 Locality (prompt 06.7, MVP-D-119): a bottom sheet asked in context over Home, or from
 * Account with `?mode=edit` (the saved area selected and "Remove my area"). One Gurugram area,
 * never an address; "Save area" is the only action and closing the sheet is the skip. "My area
 * isn't listed" saves nothing and hides the Home prompt card for this session. The budget band
 * waits for MVP-D-043. The route is a transparent modal, so Home (or Account) stays behind it.
 */
export default function LocalitySheet() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const editing = mode === 'edit';
  const { setMe } = useAuth();
  const toast = useToast();
  const offline = useOffline();
  const [localities, setLocalities] = useState<Locality[] | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'save' | 'remove' | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.request('/locations', { schema: LocalityList }),
      api.request('/me/homeowner-profile', { schema: HomeownerProfile }),
    ])
      .then(([list, profile]) => {
        if (!active) return;
        setLocalities(list.data);
        setSaved(profile.locality?.id ?? null);
        setChoice((c) => c ?? profile.locality?.id ?? null);
        setLoadFailed(false);
      })
      .catch(() => active && setLoadFailed(true));
    return () => {
      active = false;
    };
  }, [attempt]);

  const q = query.trim();
  const shown = useMemo(() => {
    const sorted = [...(localities ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name, 'en', { numeric: true }),
    );
    return q ? sorted.filter((l) => l.name.toLowerCase().includes(q.toLowerCase())) : sorted;
  }, [localities, q]);

  async function write(kind: 'save' | 'remove') {
    if (saving || offline) return;
    setSaving(kind);
    setError(null);
    try {
      const body =
        kind === 'remove'
          ? { locality_id: null }
          : editing
            ? { locality_id: choice }
            : { locality_id: choice, mark_onboarded: true as const };
      await api.request('/me/homeowner-profile', {
        method: 'PATCH',
        body,
        schema: HomeownerProfile,
      });
      // The first area is the homeowner's onboarding step (H-04, D-P15-05); a later change is not.
      if (kind === 'save' && !editing) trackHomeownerPlace(choice);
      setMe(await api.request('/me', { schema: Me }));
      if (kind === 'save') toast('Area saved');
      close();
    } catch {
      setError("We couldn't save your area. Try again.");
    } finally {
      setSaving(null);
    }
  }

  const locked = saving !== null;
  const notListed = choice === NOT_LISTED;
  const line = (
    <Text variant="small" tone="secondary">
      We only use your area to show professionals who work there. We only ask for an address when
      you order something to be delivered.
    </Text>
  );

  if (loadFailed) {
    return (
      <BottomSheet visible onClose={close} title="Where is your home?">
        {line}
        <ErrorState
          title="We couldn't load the list of areas"
          message="Try again."
          onRetry={() => {
            setLoadFailed(false);
            setAttempt((a) => a + 1);
          }}
        />
      </BottomSheet>
    );
  }

  const loading = localities === null;
  const note = loading
    ? 'Loading areas'
    : offline
      ? "You're offline. Connect to save your area."
      : choice === null
        ? 'Choose an area to save'
        : null;

  const footer = notListed ? (
    <Button
      label="Continue"
      size="md"
      onPress={() => {
        // Saves nothing; the Home prompt card stays hidden for this session.
        signInFlow.set({ areaPromptHidden: true });
        close();
      }}
    />
  ) : (
    <>
      {note ? (
        <Text variant="caption" tone="tertiary">
          {note}
        </Text>
      ) : null}
      {error ? <FieldMessage message={error} /> : null}
      <Button
        label="Save area"
        size="md"
        loadingLabel="Saving"
        loading={saving === 'save'}
        disabled={note !== null || saving === 'remove'}
        onPress={() => void write('save')}
      />
      {editing && saved ? (
        <Button
          label="Remove my area"
          variant="tertiary"
          size="md"
          loading={saving === 'remove'}
          disabled={offline || saving === 'save'}
          onPress={() => void write('remove')}
        />
      ) : null}
    </>
  );

  return (
    <BottomSheet
      visible
      onClose={close}
      title="Where is your home?"
      footer={footer}
      dismissible={!locked}
    >
      {line}
      <SearchField
        label="Search areas"
        placeholder="Search areas"
        value={query}
        disabled={loading}
        onChangeText={(v) => {
          setQuery(v);
          if (notListed) setChoice(null);
        }}
      />
      {loading ? (
        <View
          accessibilityLabel="Loading areas"
          accessibilityState={{ busy: true }}
          style={styles.list}
        >
          {SKELETON_WIDTHS.map((w, i) => (
            <View key={i} style={styles.row}>
              <View style={[styles.bone, { width: `${w}%` }]} />
            </View>
          ))}
        </View>
      ) : notListed ? (
        <Banner
          tone="info"
          title="Tatva is only in Gurugram for now"
          message="You can still browse professionals, and we'll show you all of Gurugram."
        />
      ) : (
        <>
          {q && shown.length > 0 ? (
            <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
              {shown.length} {shown.length === 1 ? 'area' : 'areas'}
            </Text>
          ) : null}
          {q && shown.length === 0 ? (
            <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
              No Gurugram area matches &lsquo;{q}&rsquo;. Check the spelling or choose &lsquo;
              {NOT_LISTED_LABEL}&rsquo;.
            </Text>
          ) : null}
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel="Areas in Gurugram"
            style={styles.list}
          >
            {shown.map((l) => (
              <AreaRow
                key={l.id}
                label={l.name}
                query={q}
                selected={choice === l.id}
                disabled={locked}
                onSelect={() => setChoice(l.id)}
              />
            ))}
            <AreaRow
              label={NOT_LISTED_LABEL}
              selected={false}
              disabled={locked}
              onSelect={() => setChoice(NOT_LISTED)}
            />
          </View>
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  list: { marginHorizontal: -space[20] },
  row: {
    minHeight: size.row,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    paddingHorizontal: space[20],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  rowOn: { backgroundColor: color.surfaceSelected },
  rowPressed: { backgroundColor: color.bgSubtle },
  rowText: { flex: 1, minWidth: 0 },
  match: { fontFamily: FONT.textMedium },
  radio: {
    width: size.control,
    height: size.control,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { borderWidth: size.indicator, borderColor: color.borderSelected },
  dot: {
    width: space[8] + space[2],
    height: space[8] + space[2],
    borderRadius: radius.ctl,
    backgroundColor: color.actionPrimary,
  },
  bone: { height: space[16], borderRadius: radius.xs, backgroundColor: color.bgSunken },
});
