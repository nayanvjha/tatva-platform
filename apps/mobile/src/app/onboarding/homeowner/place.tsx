import { HomeownerProfile, LocalityList, Me, type Locality } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { Radio } from '@/components/Choice';
import { FieldMessage } from '@/components/FieldMessage';
import { Stack } from '@/components/Layout';
import { SearchField } from '@/components/SearchField';
import { ErrorState, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, NetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';

const NOT_LISTED = 'not_listed';

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/home');
}

/**
 * H-04 Locality (04 H-04), asked in context in the native app (MVP-D-119): from the homeowner
 * home, or from Account with `?mode=edit`. Locality only, never an address. The budget band
 * waits for the founder's band values (MVP-D-043), so it is not asked.
 */
export default function PlaceStep() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const editing = mode === 'edit';
  const { setMe } = useAuth();
  const [localities, setLocalities] = useState<Locality[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'continue' | 'skip' | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.request('/locations', { schema: LocalityList }),
      api.request('/me/homeowner-profile', { schema: HomeownerProfile }),
    ])
      .then(([list, profile]) => {
        if (!active) return;
        setLocalities(list.data);
        setChoice((c) => c ?? profile.locality?.id ?? null);
      })
      .catch((err: unknown) => active && setLoadError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [attempt]);

  const shown = useMemo(() => {
    const sorted = [...(localities ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((l) => l.name.toLowerCase().includes(q)) : sorted;
  }, [localities, query]);

  async function save(kind: 'continue' | 'skip') {
    setSaving(kind);
    setError(null);
    try {
      const body =
        kind === 'skip'
          ? { mark_onboarded: true }
          : { locality_id: choice === NOT_LISTED ? null : choice, mark_onboarded: true };
      await api.request('/me/homeowner-profile', {
        method: 'PATCH',
        body,
        schema: HomeownerProfile,
      });
      setMe(await api.request('/me', { schema: Me }));
      leave();
    } catch (err) {
      setError(
        err instanceof NetworkError
          ? editing
            ? messageFor(err)
            : 'Connect to continue, or skip this step.'
          : "We couldn't save your answer. Try again.",
      );
    } finally {
      setSaving(null);
    }
  }

  return (
    <TaskScreen
      title="Where is your home?"
      lede="We use this only to suggest professionals who work in your area."
      footer={
        <Stack gap={8}>
          <Button
            label={editing ? 'Save' : 'Continue'}
            loading={saving === 'continue'}
            loadingLabel="Saving"
            disabled={choice === null || saving !== null}
            reason={choice === null ? 'Choose your area.' : undefined}
            onPress={() => void save('continue')}
          />
          {editing ? null : (
            <Button
              label="Skip"
              variant="tertiary"
              loading={saving === 'skip'}
              disabled={saving !== null}
              onPress={() => void save('skip')}
            />
          )}
        </Stack>
      }
    >
      {loadError ? (
        <ErrorState
          title="We couldn't load the list of areas."
          message={editing ? 'Try again.' : 'Try again, or skip this step.'}
          onRetry={() => {
            setLoadError(null);
            setAttempt((a) => a + 1);
          }}
        />
      ) : localities === null ? (
        <Skeleton lines={8} />
      ) : (
        <Stack gap={16}>
          <SearchField label="Search Gurugram areas" value={query} onChangeText={setQuery} />
          <View accessibilityRole="radiogroup">
            {shown.length === 0 ? (
              <Text variant="body">
                No Gurugram area matches &lsquo;{query}&rsquo;. Check the spelling or choose
                &lsquo;My area isn&rsquo;t listed&rsquo;.
              </Text>
            ) : (
              shown.map((l) => (
                <Radio
                  key={l.id}
                  label={l.name}
                  selected={choice === l.id}
                  onSelect={() => setChoice(l.id)}
                />
              ))
            )}
            <Radio
              label="My area isn't listed"
              selected={choice === NOT_LISTED}
              onSelect={() => setChoice(NOT_LISTED)}
            />
          </View>
          {choice === NOT_LISTED ? (
            <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
              Tatva is only in Gurugram for now. You can still browse professionals, and we&apos;ll
              show you all of Gurugram.
            </Text>
          ) : null}
          {error ? <FieldMessage message={error} /> : null}
        </Stack>
      )}
    </TaskScreen>
  );
}
