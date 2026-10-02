import { ServiceList, ServicesResult, type Category, type Service } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button } from '@/components/Button';
import { FilterChip } from '@/components/Display';
import { FieldMessage } from '@/components/FieldMessage';
import { Row, Stack } from '@/components/Layout';
import { ErrorState, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { messageFor } from '@/lib/errors';
import { saveStep, useProfessional } from '@/lib/professional';

type Section = { category: Category; services: Service[] };

/**
 * P-04 Services (04 P-04): one section per chosen category, main first. A category with no
 * services yet says so and does not block (services are [MISSING] until ops add them, D-P4-02).
 */
export default function ServicesStep() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { pro, error: proError, reload } = useProfessional();
  const [sections, setSections] = useState<Section[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!pro) return;
    let active = true;
    Promise.all(
      pro.categories.map((category) =>
        api
          .request(`/taxonomy/categories/${category.id}/services`, { schema: ServiceList })
          .then((r) => ({ category, services: r.data })),
      ),
    )
      .then((s) => {
        if (!active) return;
        setSections(s);
        setSelected(new Set(pro.services.map((x) => x.id)));
      })
      .catch((err: unknown) => active && setLoadError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [pro]);

  const offered = (sections ?? []).some((s) => s.services.length > 0);

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
    setError(null);
  }

  async function save() {
    if (offered && selected.size === 0) {
      setError('Choose at least one service so homeowners know what you do.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (offered) {
        await api.request('/professionals/me/services', {
          method: 'PUT',
          body: { service_ids: [...selected] },
          schema: ServicesResult,
        });
      }
      if (from) {
        router.back();
        return;
      }
      // P-05 (portfolio) and P-06 (verification) arrive in P6 and P7 (D-P4-05).
      await saveStep('P-07');
      router.push('/onboarding/pro/preview');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SERVICE_NOT_IN_CATEGORY') {
        setError('Your categories changed. Review your services.');
        setSections(null);
        reload();
      } else {
        setError(messageFor(err));
      }
    } finally {
      setSaving(false);
    }
  }

  const failed = loadError ?? proError;
  return (
    <TaskScreen
      title="Which services do you offer?"
      footer={
        <Button
          label="Continue"
          loading={saving}
          loadingLabel="Saving"
          disabled={sections === null || (offered && selected.size === 0)}
          reason={offered && selected.size === 0 ? 'Choose at least one service.' : undefined}
          onPress={() => void save()}
        />
      }
    >
      {failed ? (
        <ErrorState
          title="We couldn't load the services."
          message="Try again."
          onRetry={() => {
            setLoadError(null);
            setSections(null);
            reload();
          }}
        />
      ) : sections === null ? (
        <Skeleton lines={6} />
      ) : (
        <Stack gap={24}>
          {sections.map(({ category, services }) => (
            <Stack key={category.id} gap={8}>
              <Text variant="label">{category.name}</Text>
              {services.length === 0 ? (
                <Text variant="small" tone="secondary">
                  No services are listed for {category.name} yet. You can continue; we&apos;ll add
                  them.
                </Text>
              ) : (
                <Row gap={8} wrap>
                  {services.map((s) => (
                    <FilterChip
                      key={s.id}
                      label={s.name}
                      selected={selected.has(s.id)}
                      onPress={() => toggle(s.id)}
                    />
                  ))}
                </Row>
              )}
            </Stack>
          ))}
          {error ? <FieldMessage message={error} /> : null}
        </Stack>
      )}
    </TaskScreen>
  );
}
