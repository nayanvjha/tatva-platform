import { ProfessionalUpdateResult } from '@tatva/contracts';
import { router, useFocusEffect } from 'expo-router';
import { MapPin, Tag, Wrench } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, ListRow } from '@/components/Display';
import { FieldMessage } from '@/components/FieldMessage';
import { Stack } from '@/components/Layout';
import { ProfileImage } from '@/components/ProfileImage';
import { useToast } from '@/components/Overlays';
import { ErrorState, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { TextField } from '@/components/TextField';
import { api, ApiError } from '@/lib/api';
import { fieldErrors, useProfessional } from '@/lib/professional';

type Form = {
  display_name: string;
  business_name: string;
  headline: string;
  bio: string;
  years_experience: string;
  team_size: string;
  gstin: string;
  coa_registration_no: string;
};
const digits = (v: string) => v.replace(/[^0-9]/g, '');

/**
 * P-12 Edit profile (04 P-12). Re-review of sensitive fields for verified professionals arrives
 * with verification (P7); until then every change saves at once (D-P4-03).
 */
export default function EditProfile() {
  const { pro, error: loadError, reload, loading } = useProfessional();
  const toast = useToast();
  // Categories, area and services are edited on their own screens: refresh on return.
  useFocusEffect(useCallback(() => reload(), [reload]));
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (pro && form === null) {
    const initial: Form = {
      display_name: pro.display_name,
      business_name: pro.business_name ?? '',
      headline: pro.headline ?? '',
      bio: pro.bio ?? '',
      years_experience: pro.years_experience?.toString() ?? '',
      team_size: pro.team_size?.toString() ?? '',
      gstin: pro.gstin ?? '',
      coa_registration_no: pro.coa_registration_no ?? '',
    };
    setForm(initial);
    setSaved(initial);
  }

  const needsCoa = pro?.categories.some((c) => c.requires_registration === 'coa') ?? false;
  const dirty = form !== null && saved !== null && JSON.stringify(form) !== JSON.stringify(saved);
  const set = (key: keyof Form) => (value: string) => form && setForm({ ...form, [key]: value });
  const orNull = (v: string) => v.trim() || null;

  async function save() {
    if (!form) return;
    setSaving(true);
    setError(null);
    setErrors({});
    try {
      await api.request('/professionals/me', {
        method: 'PATCH',
        body: {
          display_name: form.display_name.trim(),
          business_name: orNull(form.business_name),
          headline: orNull(form.headline),
          bio: orNull(form.bio),
          years_experience: form.years_experience ? Number(form.years_experience) : null,
          team_size: form.team_size ? Number(form.team_size) : null,
          gstin: orNull(form.gstin.toUpperCase()),
          ...(needsCoa || pro?.coa_registration_no
            ? { coa_registration_no: orNull(form.coa_registration_no) }
            : {}),
        },
        schema: ProfessionalUpdateResult,
      });
      setSaved(form);
      toast('Saved');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COA_REQUIRED') {
        setErrors({
          coa_registration_no:
            "Enter your Council of Architecture registration number. It's required for the Architect category.",
        });
      } else {
        const byField = fieldErrors(err);
        if (Object.keys(byField).length > 0) setErrors(byField);
        else setError("We couldn't save your changes. They're still here. Try again.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <TaskScreen
      title="Edit profile"
      footer={
        <Stack gap={8}>
          <Button
            label="Save"
            loading={saving}
            loadingLabel="Saving"
            disabled={!dirty}
            onPress={() => void save()}
          />
          <Button
            label="Preview"
            variant="tertiary"
            onPress={() => router.push('/onboarding/pro/preview')}
          />
        </Stack>
      }
    >
      {loadError ? (
        <ErrorState title="We couldn't load your profile." message={loadError} onRetry={reload} />
      ) : loading || !form ? (
        <Skeleton lines={8} />
      ) : (
        <Stack gap={16}>
          {pro ? <ProfileImage pro={pro} onChanged={reload} /> : null}
          <TextField
            label="Display name"
            value={form.display_name}
            maxLength={80}
            onChangeText={set('display_name')}
          />
          <TextField
            label="Business name"
            optional
            value={form.business_name}
            maxLength={120}
            onChangeText={set('business_name')}
          />
          <TextField
            label="Headline"
            optional
            value={form.headline}
            maxLength={120}
            onChangeText={set('headline')}
          />
          <TextField
            label="Bio"
            optional
            multiline
            showCounter
            maxLength={400}
            placeholder="Tell homeowners how you work, in a few lines."
            value={form.bio}
            onChangeText={set('bio')}
          />
          <TextField
            label="Years of experience"
            keyboardType="number-pad"
            maxLength={2}
            value={form.years_experience}
            onChangeText={(v) => {
              const d = digits(v);
              set('years_experience')(d === '' ? '' : String(Math.min(70, Number(d))));
            }}
          />
          <TextField
            label="Team size"
            optional
            keyboardType="number-pad"
            maxLength={4}
            value={form.team_size}
            onChangeText={(v) => set('team_size')(digits(v).replace(/^0+/, ''))}
          />
          <TextField
            label="GSTIN"
            optional
            autoCapitalize="characters"
            maxLength={15}
            value={form.gstin}
            error={errors.gstin}
            onChangeText={set('gstin')}
          />
          {needsCoa ? (
            <TextField
              label="Council of Architecture registration number"
              maxLength={40}
              value={form.coa_registration_no}
              error={errors.coa_registration_no}
              onChangeText={set('coa_registration_no')}
            />
          ) : null}
          {error ? <FieldMessage message={error} /> : null}
          <View>
            <ListRow
              title="Categories and experience"
              supporting={pro?.categories.map((c) => c.name).join(', ')}
              icon={Tag}
              onPress={() => router.push('/onboarding/pro/category?from=edit')}
            />
            <Divider inset />
            <ListRow
              title="Where you work"
              supporting={pro ? `${pro.localities.length} localities` : undefined}
              icon={MapPin}
              onPress={() => router.push('/onboarding/pro/area?from=edit')}
            />
            <Divider inset />
            <ListRow
              title="Services"
              supporting={pro ? `${pro.services.length} chosen` : undefined}
              icon={Wrench}
              onPress={() => router.push('/onboarding/pro/services?from=edit')}
            />
          </View>
        </Stack>
      )}
    </TaskScreen>
  );
}
