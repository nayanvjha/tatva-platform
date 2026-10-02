import { LocalitiesResult, LocalityList, type Locality } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox, Switch } from '@/components/Choice';
import { FieldMessage } from '@/components/FieldMessage';
import { SearchField } from '@/components/SearchField';
import { Stack } from '@/components/Layout';
import { ErrorState, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/errors';
import { saveStep, useProfessional } from '@/lib/professional';

/** P-03 Service area (04 P-03): at least one Gurugram locality, or all of Gurugram. */
export default function AreaStep() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { pro } = useProfessional();
  const [localities, setLocalities] = useState<Locality[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [prefilled, setPrefilled] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .request('/locations', { schema: LocalityList })
      .then((r) => active && setLocalities(r.data))
      .catch((err: unknown) => active && setLoadError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [attempt]);

  if (pro && !prefilled) {
    setPrefilled(true);
    setSelected(new Set(pro.localities.map((l) => l.id)));
  }

  const all = localities !== null && localities.length > 0 && selected.size === localities.length;
  const shown = useMemo(() => {
    const sorted = [...(localities ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((l) => l.name.toLowerCase().includes(q)) : sorted;
  }, [localities, query]);

  function toggle(id: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
    setError(null);
  }

  async function save() {
    if (selected.size === 0) {
      setError('Choose at least one locality, or All of Gurugram.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.request('/professionals/me/localities', {
        method: 'PUT',
        body: all ? { all_gurugram: true } : { locality_ids: [...selected] },
        schema: LocalitiesResult,
      });
      if (from) {
        router.back();
        return;
      }
      await saveStep('P-04');
      router.push('/onboarding/pro/services');
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <TaskScreen
      title="Where do you work?"
      lede="Homeowners searching in these areas can find you."
      footer={
        <Button
          label="Continue"
          loading={saving}
          loadingLabel="Saving"
          disabled={selected.size === 0}
          reason={selected.size === 0 ? 'Choose at least one locality.' : undefined}
          onPress={() => void save()}
        />
      }
    >
      {loadError ? (
        <ErrorState
          title="We couldn't load the localities."
          message="Try again."
          onRetry={() => {
            setLoadError(null);
            setAttempt((a) => a + 1);
          }}
        />
      ) : localities === null ? (
        <Skeleton lines={8} />
      ) : (
        <Stack gap={16}>
          <SearchField label="Search localities" value={query} onChangeText={setQuery} />
          <Switch
            label="All of Gurugram"
            value={all}
            onChange={(on) => setSelected(on ? new Set(localities.map((l) => l.id)) : new Set())}
          />
          <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
            {selected.size} selected
          </Text>
          {shown.length === 0 ? (
            <Text variant="body">
              No locality matches &lsquo;{query}&rsquo;. Check the spelling or choose All of
              Gurugram.
            </Text>
          ) : (
            <View>
              {shown.map((l) => (
                <Checkbox
                  key={l.id}
                  label={l.name}
                  description={l.zone ?? undefined}
                  checked={selected.has(l.id)}
                  onChange={(on) => toggle(l.id, on)}
                />
              ))}
            </View>
          )}
          {error ? <FieldMessage message={error} /> : null}
        </Stack>
      )}
    </TaskScreen>
  );
}
