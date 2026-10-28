import { ServiceList, ServicesResult, type Category, type Service } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button } from '@/components/Button';
import { Row, Stack } from '@/components/Layout';
import { useToast } from '@/components/Overlays';
import { Bone, Bones, RoleCard, ServiceChip } from '@/components/pro/parts';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { OFFLINE_SAVE, saveProblem, useProfessionalRole, useRateLimit } from '@/lib/pro-onboarding';
import { saveStep, useProfessional } from '@/lib/professional';
import { trackProStep } from '@/lib/onboarding-events';
import { space } from '@/theme';

type Section = { category: Category; services: Service[] };

/**
 * P-04 Services (pro-onboarding sheet): one group per chosen category, main first, with chips
 * that toggle. When Tatva has listed no services yet the screen says so plainly and Continue
 * stays enabled (D-P4-02). `?from=` is edit mode.
 */
export default function ServicesStep() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const edit = !!from;
  const toast = useToast();
  const offline = useOffline();
  const { forget } = useAuth();
  const role = useProfessionalRole();
  const rate = useRateLimit();
  const { pro, error: proError, errorCode, reload } = useProfessional();
  const [sections, setSections] = useState<Section[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [changed, setChanged] = useState(false);
  const [failed, setFailed] = useState(false);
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
        // Keep choices that are still valid; on the first load, start from the saved set.
        const valid = new Set(s.flatMap((x) => x.services.map((v) => v.id)));
        setSelected((prev) => {
          const base = prev ?? new Set(pro.services.map((x) => x.id));
          return new Set([...base].filter((id) => valid.has(id)));
        });
      })
      .catch(() => active && setLoadError(true));
    return () => {
      active = false;
    };
  }, [pro]);

  const offered = (sections ?? []).some((s) => s.services.length > 0);
  const chosen = selected ?? new Set<string>();

  function toggle(id: string) {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  async function save() {
    setSaving(true);
    setFailed(false);
    try {
      if (offered) {
        await api.request('/professionals/me/services', {
          method: 'PUT',
          body: { service_ids: [...chosen] },
          schema: ServicesResult,
        });
      }
      if (edit) {
        toast('Saved');
        router.back();
        return;
      }
      // Onboarding order P-04, P-05, P-06, P-07 (D-P7-23).
      trackProStep('services');
      await saveStep('P-05');
      router.push('/onboarding/pro/portfolio');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SERVICE_NOT_IN_CATEGORY') {
        // Categories changed on another device: reload the groups, keep the valid choices.
        setChanged(true);
        reload();
        return;
      }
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
    progress: edit ? undefined : { step: 4, label: 'Services' },
    appBarTitle: edit ? 'Services' : undefined,
  };
  const title = (
    <Text variant="title1" accessibilityRole="header">
      Which services do you offer?
    </Text>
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
  if (loadError || (proError && !pro)) {
    return (
      <ProScreen {...frame}>
        {title}
        <ErrorState
          title="We couldn't load the services"
          message="Try again."
          onRetry={() => {
            setLoadError(false);
            reload();
          }}
        />
      </ProScreen>
    );
  }

  const loading = sections === null;
  const reason = loading
    ? 'Loading services'
    : offline
      ? OFFLINE_SAVE
      : rate.limited
        ? `You can save again in ${rate.minutes} ${rate.minutes === 1 ? 'minute' : 'minutes'}.`
        : offered && chosen.size === 0
          ? 'Choose at least one service so homeowners know what you do.'
          : null;
  const groups: Section[] =
    sections ??
    (pro?.categories ?? []).map((category) => ({
      category,
      services: [],
    }));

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
    >
      {changed ? (
        <Banner tone="info" title="Your categories changed. Review your services." />
      ) : null}
      {failed ? (
        <Banner
          tone="danger"
          urgent
          title="We couldn't save your services. Your choices are still selected. Try again."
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
      {!loading && !offered && !changed ? (
        <Banner
          tone="neutral"
          title="Services for your categories aren't listed yet. You can continue now and choose them later from Edit profile."
        />
      ) : null}
      <Stack gap={8}>
        {title}
        <Text variant="small" tone="secondary">
          Choose what you take on yourself.
        </Text>
      </Stack>
      {groups.map(({ category, services }) => {
        const n = services.filter((s) => chosen.has(s.id)).length;
        return (
          <Stack key={category.id} gap={12}>
            <Row justify="space-between">
              <Text variant="title3" accessibilityRole="header">
                {category.name}
              </Text>
              {!loading && services.length ? (
                <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
                  {n} chosen
                </Text>
              ) : null}
            </Row>
            {loading ? (
              <Bones label="Loading services">
                <Row gap={8} wrap>
                  {[132, 96, 164].map((w) => (
                    <Bone key={w} width={w} height={space[40] + space[4]} round />
                  ))}
                </Row>
              </Bones>
            ) : services.length ? (
              <Row gap={8} wrap>
                {services.map((s) => (
                  <ServiceChip
                    key={s.id}
                    label={s.name}
                    selected={chosen.has(s.id)}
                    disabled={saving}
                    onPress={() => toggle(s.id)}
                  />
                ))}
              </Row>
            ) : (
              <Text variant="small" tone="tertiary">
                No services are listed for {category.name} yet. You can continue; we&apos;ll add
                them.
              </Text>
            )}
          </Stack>
        );
      })}
    </ProScreen>
  );
}
