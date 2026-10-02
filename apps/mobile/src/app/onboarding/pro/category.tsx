import {
  CategoryList,
  ProfessionalSelf,
  ProfessionalUpdateResult,
  type Category,
} from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button } from '@/components/Button';
import { FilterChip } from '@/components/Display';
import { FieldMessage } from '@/components/FieldMessage';
import { Row, Stack } from '@/components/Layout';
import { ErrorState, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, ApiError } from '@/lib/api';
import { messageFor } from '@/lib/errors';
import { fieldErrors, saveStep, useProfessional } from '@/lib/professional';

const MAX_ADDITIONAL = 3;
const digits = (v: string) => v.replace(/[^0-9]/g, '');

/** P-02 Category and experience (04 P-02). `?from=preview|edit` returns there after saving. */
export default function CategoryStep() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { pro, loading: proLoading } = useProfessional();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [primary, setPrimary] = useState<string | null>(null);
  const [additional, setAdditional] = useState<string[]>([]);
  const [years, setYears] = useState('');
  const [team, setTeam] = useState('');
  const [business, setBusiness] = useState('');
  const [gstin, setGstin] = useState('');
  const [coa, setCoa] = useState('');
  const [prefilled, setPrefilled] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .request('/taxonomy/categories', { schema: CategoryList })
      .then((r) => active && setCategories(r.data))
      .catch((err: unknown) => active && setLoadError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [attempt]);

  if (pro && !prefilled) {
    setPrefilled(true);
    setPrimary(pro.primary_category.id);
    setAdditional(pro.categories.filter((c) => c.id !== pro.primary_category.id).map((c) => c.id));
    setYears(pro.years_experience?.toString() ?? '');
    setTeam(pro.team_size?.toString() ?? '');
    setBusiness(pro.business_name ?? '');
    setGstin(pro.gstin ?? '');
    setCoa(pro.coa_registration_no ?? '');
  }

  const chosen = [primary, ...additional].filter(Boolean) as string[];
  const needsCoa = (categories ?? []).some(
    (c) => chosen.includes(c.id) && c.requires_registration === 'coa',
  );

  function toggleAdditional(id: string) {
    if (id === primary) return;
    if (additional.includes(id)) {
      setAdditional(additional.filter((a) => a !== id));
      setLimitHit(false);
    } else if (additional.length >= MAX_ADDITIONAL) {
      setLimitHit(true);
    } else {
      setAdditional([...additional, id]);
    }
  }

  async function save() {
    if (!primary || years === '') return;
    setSaving(true);
    setError(null);
    setErrors({});
    const fields = {
      years_experience: Number(years),
      team_size: team ? Number(team) : undefined,
      business_name: business.trim() || undefined,
      gstin: gstin.trim().toUpperCase() || undefined,
      coa_registration_no: needsCoa ? coa.trim() || undefined : undefined,
    };
    try {
      if (!pro) {
        await api.request('/professionals/me', {
          method: 'POST',
          body: { primary_category_id: primary, additional_category_ids: additional, ...fields },
          schema: ProfessionalSelf,
        });
      } else {
        await api.request('/professionals/me', {
          method: 'PATCH',
          body: {
            years_experience: fields.years_experience,
            team_size: fields.team_size ?? null,
            business_name: fields.business_name ?? null,
            gstin: fields.gstin ?? null,
            ...(needsCoa ? { coa_registration_no: fields.coa_registration_no ?? null } : {}),
          },
          schema: ProfessionalUpdateResult,
        });
        await api.request('/professionals/me/categories', {
          method: 'POST',
          body: { primary_category_id: primary, additional_category_ids: additional },
          schema: ProfessionalUpdateResult,
        });
      }
      if (from) {
        router.back();
        return;
      }
      await saveStep('P-03');
      router.push('/onboarding/pro/area');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COA_REQUIRED') {
        setErrors({ coa: 'Enter your Council of Architecture registration number to continue.' });
      } else if (err instanceof ApiError && err.code === 'CATEGORY_INACTIVE') {
        setError('A category you chose is no longer offered. Choose another category.');
        setAttempt((a) => a + 1);
      } else {
        const byField = fieldErrors(err);
        if (Object.keys(byField).length > 0) setErrors(byField);
        else setError(messageFor(err));
      }
    } finally {
      setSaving(false);
    }
  }

  const loading = proLoading || (categories === null && !loadError);
  return (
    <TaskScreen
      title="What do you do?"
      footer={
        <Button
          label="Continue"
          loading={saving}
          loadingLabel="Saving"
          disabled={!primary || years === '' || loading}
          reason={
            !primary
              ? 'Choose your main category.'
              : years === ''
                ? 'Add your years of experience.'
                : undefined
          }
          onPress={() => void save()}
        />
      }
    >
      {loadError ? (
        <ErrorState
          title="We couldn't load the categories."
          message="Check your connection and try again."
          onRetry={() => {
            setLoadError(null);
            setAttempt((a) => a + 1);
          }}
        />
      ) : loading ? (
        <Skeleton lines={6} />
      ) : (categories ?? []).length === 0 ? (
        <ErrorState
          title="Categories aren't available right now."
          message="Try again in a few minutes."
          onRetry={() => setAttempt((a) => a + 1)}
        />
      ) : (
        <Stack gap={24}>
          <Stack gap={8}>
            <Text variant="label">Your main category</Text>
            <Row gap={8} wrap accessibilityRole="radiogroup">
              {categories!.map((c) => (
                <FilterChip
                  key={c.id}
                  label={c.name}
                  single
                  selected={primary === c.id}
                  onPress={() => {
                    setPrimary(c.id);
                    setAdditional(additional.filter((a) => a !== c.id));
                  }}
                />
              ))}
            </Row>
          </Stack>
          <Stack gap={8}>
            <Text variant="label">Other categories (optional)</Text>
            <Text variant="small" tone={limitHit ? 'danger' : 'secondary'}>
              {limitHit
                ? 'You can add up to 3 more categories. Remove one to choose another.'
                : 'Add up to 3 more.'}
            </Text>
            <Row gap={8} wrap>
              {categories!
                .filter((c) => c.id !== primary)
                .map((c) => (
                  <FilterChip
                    key={c.id}
                    label={c.name}
                    selected={additional.includes(c.id)}
                    onPress={() => toggleAdditional(c.id)}
                  />
                ))}
            </Row>
          </Stack>
          <TextField
            label="Years of experience"
            keyboardType="number-pad"
            value={years}
            maxLength={2}
            onChangeText={(v) => {
              const d = digits(v);
              setYears(d === '' ? '' : String(Math.min(70, Number(d))));
            }}
          />
          <TextField
            label="Team size"
            optional
            keyboardType="number-pad"
            value={team}
            maxLength={4}
            onChangeText={(v) => setTeam(digits(v).replace(/^0+/, ''))}
          />
          <TextField
            label="Business name"
            optional
            value={business}
            maxLength={120}
            onChangeText={setBusiness}
          />
          <TextField
            label="GSTIN"
            optional
            autoCapitalize="characters"
            value={gstin}
            maxLength={15}
            error={errors.gstin}
            onChangeText={setGstin}
          />
          {needsCoa ? (
            <TextField
              label="Council of Architecture registration number"
              helper="The title 'Architect' appears on your profile only after we check this number with the Council of Architecture. This is required by the Architects Act, 1972."
              value={coa}
              maxLength={40}
              error={errors.coa}
              onChangeText={setCoa}
            />
          ) : null}
          {error ? <FieldMessage message={error} /> : null}
        </Stack>
      )}
    </TaskScreen>
  );
}
