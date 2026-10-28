import { LocalitiesResult, LocalityList, type Locality } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { Search } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, Tag } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { Row, Stack } from '@/components/Layout';
import { useToast } from '@/components/Overlays';
import { Bone, Bones, CheckRow, LinkAction, RoleCard, SelectedChip } from '@/components/pro/parts';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { SearchField } from '@/components/SearchField';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { OFFLINE_SAVE, saveProblem, useProfessionalRole, useRateLimit } from '@/lib/pro-onboarding';
import { saveStep, useProfessional } from '@/lib/professional';
import { trackProStep } from '@/lib/onboarding-events';
import { color, radius, size, space } from '@/theme';

/** Chips shown before "+n more" (pro-onboarding "Many selected": two lines, then the count). */
const CHIPS_SHOWN = 3;
const NONE_REASON = 'Choose at least one locality, or All of Gurugram.';

/**
 * P-03 Service area (pro-onboarding sheet): one bordered row for all of Gurugram, removable chips
 * with a live count, a search that pins under the AppBar, and the localities A to Z with a
 * trailing checkbox. `?from=` is edit mode.
 */
export default function AreaStep() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const edit = !!from;
  const toast = useToast();
  const offline = useOffline();
  const { forget } = useAuth();
  const role = useProfessionalRole();
  const rate = useRateLimit();
  const { pro, errorCode, reload } = useProfessional();
  const [localities, setLocalities] = useState<Locality[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [prefilled, setPrefilled] = useState(false);
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .request('/locations', { schema: LocalityList })
      .then((r) => active && setLocalities(r.data))
      .catch(() => active && setLoadError(true));
    return () => {
      active = false;
    };
  }, [attempt]);

  if (pro && !prefilled) {
    setPrefilled(true);
    setSelected(new Set(pro.localities.map((l) => l.id)));
  }

  const sorted = useMemo(
    () => [...(localities ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [localities],
  );
  const total = sorted.length;
  const all = total > 0 && sorted.every((l) => selected.has(l.id));
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((l) => l.name.toLowerCase().includes(q)) : sorted;
  }, [sorted, query]);
  const chosen = sorted.filter((l) => selected.has(l.id));

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  async function save() {
    if (selected.size === 0) return;
    setSaving(true);
    setFailed(false);
    try {
      const saved = await api.request('/professionals/me/localities', {
        method: 'PUT',
        body: all ? { all_gurugram: true } : { locality_ids: [...selected] },
        schema: LocalitiesResult,
      });
      if (edit) {
        toast('Saved');
        router.back();
        return;
      }
      trackProStep('area', { locality_count: saved.localities.length });
      await saveStep('P-04');
      router.push('/onboarding/pro/services');
    } catch (err) {
      const problem = saveProblem(err);
      if (problem.kind === 'rate') rate.start(problem.minutes);
      else if (problem.kind === 'role') role.markRefused();
      else if (problem.kind === 'session') {
        await forget();
        router.replace('/sign-in');
      } else setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const frame = {
    progress: edit ? undefined : { step: 3, label: 'Service area' },
    appBarTitle: edit ? 'Service area' : undefined,
  };
  const head = (
    <Stack gap={8}>
      <Text variant="title1" accessibilityRole="header">
        Where do you work?
      </Text>
      <Text variant="small" tone="secondary">
        Homeowners searching in these areas can find you.
      </Text>
    </Stack>
  );

  if (role.mismatch || errorCode === 'ROLE_REQUIRED') {
    return (
      <ProScreen {...frame}>
        <RoleCard
          switching={role.switching}
          error={role.error}
          onSwitch={() => void role.switchToProfessional().then((ok) => ok && reload())}
        />
      </ProScreen>
    );
  }
  if (loadError) {
    return (
      <ProScreen {...frame}>
        {head}
        <ErrorState
          title="We couldn't load the localities"
          message="Try again."
          onRetry={() => {
            setLoadError(false);
            setAttempt((a) => a + 1);
          }}
        />
      </ProScreen>
    );
  }

  const loading = localities === null;
  const reason = loading
    ? 'Loading localities'
    : offline
      ? OFFLINE_SAVE
      : rate.limited
        ? `You can save again in ${rate.minutes} ${rate.minutes === 1 ? 'minute' : 'minutes'}.`
        : selected.size === 0
          ? NONE_REASON
          : null;
  const n = selected.size;
  const count = all
    ? `All ${total} selected`
    : edit && n > total / 2
      ? `${n} of ${total} selected`
      : `${n} selected`;

  return (
    <ProScreen
      {...frame}
      footer={
        <StepAction
          label={edit ? 'Save' : 'Continue'}
          loading={saving}
          disabled={!!reason}
          reason={reason}
          onPress={() => void save()}
        />
      }
      before={
        <>
          {failed ? (
            <Banner
              tone="danger"
              urgent
              title="We couldn't save your areas. Your choices are still selected. Try again."
              action={
                <Button
                  label="Try again"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => void save()}
                />
              }
            />
          ) : null}
          {rate.limited ? (
            <Banner
              tone="warning"
              title={`You've made a lot of changes in a short time. Try again in ${rate.minutes} ${rate.minutes === 1 ? 'minute' : 'minutes'}.`}
            />
          ) : null}
          {head}
          <Stack gap={12}>
            <View style={styles.boxRow}>
              <CheckRow
                label="All of Gurugram"
                checked={all}
                disabled={loading || saving}
                onPress={() => setSelected(all ? new Set() : new Set(sorted.map((l) => l.id)))}
              />
            </View>
            {n > 0 && !loading ? (
              <View>
                <Row gap={8} wrap>
                  {all ? (
                    <SelectedChip
                      label="All of Gurugram"
                      disabled={saving}
                      onRemove={() => setSelected(new Set())}
                    />
                  ) : (
                    <>
                      {chosen.slice(0, CHIPS_SHOWN).map((l) => (
                        <SelectedChip
                          key={l.id}
                          label={l.name}
                          disabled={saving}
                          onRemove={() => toggle(l.id)}
                        />
                      ))}
                      {n > CHIPS_SHOWN ? <Tag label={`+${n - CHIPS_SHOWN} more`} /> : null}
                    </>
                  )}
                </Row>
                <Row justify="space-between">
                  {n > 1 && !all ? (
                    <LinkAction label="Clear all" onPress={() => setSelected(new Set())} />
                  ) : (
                    <View />
                  )}
                  <View style={styles.count}>
                    <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
                      {count}
                    </Text>
                  </View>
                </Row>
              </View>
            ) : null}
          </Stack>
        </>
      }
      pinned={
        <SearchField
          label="Search localities"
          placeholder="Search localities"
          value={query}
          disabled={loading}
          onChangeText={setQuery}
        />
      }
    >
      {loading ? (
        <Bones label="Loading localities">
          {[62, 48, 70, 40, 56, 66, 44, 58].map((w) => (
            <View key={w} style={styles.skRow}>
              <Bone width={`${w}%`} height={space[12] + space[2]} />
              <Bone width={size.control} height={size.control} />
            </View>
          ))}
        </Bones>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={Search}
          title={`No locality matches "${query.trim()}"`}
          body="Check the spelling or choose All of Gurugram."
          action={
            <Button
              label="Clear search"
              variant="tertiary"
              size="md"
              fullWidth={false}
              onPress={() => setQuery('')}
            />
          }
        />
      ) : (
        <View accessibilityRole="list" accessibilityLabel="Localities you serve">
          {shown.map((l, i) => (
            <View key={l.id}>
              {i > 0 ? <Divider /> : null}
              <CheckRow
                label={l.name}
                checked={selected.has(l.id)}
                disabled={saving}
                onPress={() => toggle(l.id)}
              />
            </View>
          ))}
        </View>
      )}
    </ProScreen>
  );
}

const styles = StyleSheet.create({
  boxRow: {
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
    borderRadius: radius.tile,
    backgroundColor: color.surfaceRaised,
    paddingHorizontal: space[16],
  },
  count: { minHeight: size.target, justifyContent: 'center' },
  skRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: size.row,
  },
});
