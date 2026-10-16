import { ProfessionalUpdateResult, ServiceList, type ProfessionalSelf } from '@tatva/contracts';
import type { Href } from 'expo-router';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import { ArrowLeftRight } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View, type TextInput } from 'react-native';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { Stack } from '@/components/Layout';
import { Dialog, useToast } from '@/components/Overlays';
import { Bone, Bones, FinishList } from '@/components/pro/parts';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { ProfileImage } from '@/components/ProfileImage';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Stepper } from '@/components/Stepper';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  OFFLINE_SAVE,
  saveProblem,
  summarise,
  useProfessionalRole,
  useRateLimit,
} from '@/lib/pro-onboarding';
import {
  fieldErrors,
  MISSING_LABEL,
  MISSING_LATER,
  MISSING_ORDER,
  MISSING_ROUTE,
  useProfessional,
} from '@/lib/professional';
import type { UploadPhase } from '@/lib/upload';
import { color, space } from '@/theme';

type Form = {
  display_name: string;
  business_name: string;
  headline: string;
  bio: string;
  years_experience: number | null;
  team_size: number | null;
  gstin: string;
  coa_registration_no: string;
};
type Key = keyof Form;
const KEYS: Key[] = [
  'display_name',
  'business_name',
  'headline',
  'bio',
  'years_experience',
  'team_size',
  'gstin',
  'coa_registration_no',
];

const BIO_MAX = 400;
const GSTIN = /^[0-9]{2}[A-Z0-9]{13}$/;
const MSG = {
  display_name: 'Enter a name of 2 to 80 characters.',
  business_name: 'Enter at least 2 characters, or leave this empty.',
  headline: 'Keep the headline to 120 characters.',
  bio: 'Keep your bio to 400 characters.',
  years_experience: 'Enter a number from 0 to 70.',
  team_size: 'Enter a number of 1 or more.',
  gstin:
    "This GSTIN doesn't look right. A GSTIN has 15 characters. Check it or leave the field empty.",
  coa_registration_no:
    "Enter your Council of Architecture registration number. It's required for the Architect category.",
} as const;
const ALL_LOCALITIES = 26;
const PHOTO_BUSY: UploadPhase[] = ['preparing', 'uploading', 'checking'];

const formOf = (pro: ProfessionalSelf): Form => ({
  display_name: pro.display_name,
  business_name: pro.business_name ?? '',
  headline: pro.headline ?? '',
  bio: pro.bio ?? '',
  years_experience: pro.years_experience,
  team_size: pro.team_size,
  gstin: pro.gstin ?? '',
  coa_registration_no: pro.coa_registration_no ?? '',
});

/** Checked on Save (pro-profile "Field validation set"); GSTIN also on blur. */
function validate(f: Form, needsCoa: boolean): Partial<Record<Key, string>> {
  const e: Partial<Record<Key, string>> = {};
  const name = f.display_name.trim();
  if (name.length < 2 || name.length > 80) e.display_name = MSG.display_name;
  const biz = f.business_name.trim();
  if (biz && biz.length < 2) e.business_name = MSG.business_name;
  if (f.headline.trim().length > 120) e.headline = MSG.headline;
  if (f.bio.trim().length > BIO_MAX) e.bio = MSG.bio;
  if (f.years_experience !== null && (f.years_experience < 0 || f.years_experience > 70))
    e.years_experience = MSG.years_experience;
  if (f.team_size !== null && f.team_size < 1) e.team_size = MSG.team_size;
  if (f.gstin.trim() && !GSTIN.test(f.gstin.trim())) e.gstin = MSG.gstin;
  if (needsCoa && !f.coa_registration_no.trim()) e.coa_registration_no = MSG.coa_registration_no;
  return e;
}

/**
 * P-12 Edit profile (pro-profile sheet): one scroll column in six sections, one sticky Save that
 * is on only when something changed. Categories, area and services save on their own screens;
 * the profile photo saves itself. Re-review of sensitive fields for verified professionals
 * arrives with verification (P7); until then every change applies at once (D-P4-03).
 */
export default function EditProfile() {
  const { pro, error: loadError, errorCode, reload, refresh, loading } = useProfessional();
  const toast = useToast();
  const offline = useOffline();
  const { forget } = useAuth();
  const role = useProfessionalRole();
  const rate = useRateLimit();
  const navigation = useNavigation();
  // Categories, area and services are edited on their own screens: re-read on return.
  useFocusEffect(useCallback(() => refresh(), [refresh]));
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoPhase, setPhotoPhase] = useState<UploadPhase>('idle');
  const [servicesListed, setServicesListed] = useState<boolean | null>(null);
  const [leave, setLeave] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const changedRef = useRef(0);
  const refs = useRef<Partial<Record<Key, TextInput | null>>>({});

  if (pro && form === null) {
    setForm(formOf(pro));
    setSaved(formOf(pro));
  }

  // Whether Tatva lists any service for the held categories ("Services you offer" without Change).
  const catKey = pro?.categories.map((c) => c.id).join(',') ?? '';
  useEffect(() => {
    if (!pro) return;
    let active = true;
    Promise.all(
      pro.categories.map((c) =>
        api.request(`/taxonomy/categories/${c.id}/services`, { schema: ServiceList }),
      ),
    )
      .then((lists) => active && setServicesListed(lists.some((l) => l.data.length > 0)))
      .catch(() => active && setServicesListed(true));
    return () => {
      active = false;
    };
    // The category set is what matters; the profile object changes on every re-read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catKey]);

  const changed = form && saved ? KEYS.filter((k) => form[k] !== saved[k]) : [];
  const photoBusy = PHOTO_BUSY.includes(photoPhase);
  const unsaved = changed.length + (photoBusy ? 1 : 0);
  useEffect(() => {
    changedRef.current = unsaved;
  });

  // Back (AppBar, Android, gesture) with changes opens "Discard your changes?".
  useEffect(
    () =>
      navigation.addListener('beforeRemove', (e) => {
        if (changedRef.current === 0) return;
        e.preventDefault();
        pending.current = () => navigation.dispatch(e.data.action);
        setLeave(true);
      }),
    [navigation],
  );

  function guard(go: () => void) {
    if (unsaved === 0) go();
    else {
      pending.current = go;
      setLeave(true);
    }
  }
  const go = (href: Href) => guard(() => router.push(href));

  const needsCoa = pro?.categories.some((c) => c.requires_registration === 'coa') ?? false;
  const set = (key: Key) => (value: string) => {
    if (!form) return;
    setForm({ ...form, [key]: value });
  };

  function checkGstin() {
    if (!form) return;
    const v = form.gstin.trim();
    setErrors(({ gstin: _g, ...rest }) =>
      v && !GSTIN.test(v) ? { ...rest, gstin: MSG.gstin } : rest,
    );
  }

  async function save() {
    if (!form || !saved) return;
    if (photoBusy) {
      toast('Your photo is still being checked. Try again in a moment.');
      return;
    }
    const found = validate(form, needsCoa);
    setErrors(found);
    const first = KEYS.find((k) => found[k]);
    if (first) {
      refs.current[first]?.focus();
      return;
    }
    setSaving(true);
    setFailed(false);
    const orNull = (v: string) => v.trim() || null;
    const body: Record<string, unknown> = {};
    for (const k of changed) {
      const v = form[k];
      body[k] = typeof v === 'string' ? (k === 'gstin' ? orNull(v.toUpperCase()) : orNull(v)) : v;
    }
    try {
      await api.request('/professionals/me', {
        method: 'PATCH',
        body,
        schema: ProfessionalUpdateResult,
      });
      setSaved(form);
      toast('Saved');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COA_REQUIRED') {
        setErrors({ coa_registration_no: MSG.coa_registration_no });
        refs.current.coa_registration_no?.focus();
      } else {
        const byField = fieldErrors(err);
        const problem = saveProblem(err);
        if (Object.keys(byField).length > 0) setErrors(byField);
        else if (problem.kind === 'rate') rate.start(problem.minutes);
        else if (problem.kind === 'role') role.markRefused();
        else if (problem.kind === 'session') {
          await forget();
          router.replace('/sign-in');
        } else setFailed(true);
      }
    } finally {
      setSaving(false);
    }
  }

  const mismatch = role.mismatch || errorCode === 'ROLE_REQUIRED';
  if (mismatch) {
    return (
      <ProScreen appBarTitle="Edit profile">
        <EmptyState
          icon={ArrowLeftRight}
          title="You're using Tatva as a homeowner."
          body="Switch to your professional side to edit this profile."
          action={
            <Button
              label="Switch to professional"
              size="md"
              fullWidth={false}
              loading={role.switching}
              loadingLabel="Switching"
              onPress={() => void role.switchToProfessional().then((ok) => ok && reload())}
            />
          }
        />
      </ProScreen>
    );
  }

  const n = changed.length;
  const reason = offline
    ? OFFLINE_SAVE
    : rate.limited
      ? `You can save again in ${rate.minutes} ${rate.minutes === 1 ? 'minute' : 'minutes'}.`
      : null;
  const missingItems = pro
    ? MISSING_ORDER.filter((m) => pro.profile_missing_items.includes(m))
    : [];
  const noMain = missingItems.includes('primary_category');
  const ro = saving;
  const area =
    pro && pro.localities.length >= ALL_LOCALITIES
      ? 'All of Gurugram'
      : summarise(pro?.localities.map((l) => l.name) ?? []);

  return (
    <ProScreen
      appBarTitle="Edit profile"
      appBarAction={
        loadError || !form
          ? undefined
          : { label: 'Preview', onPress: () => go('/onboarding/pro/preview') }
      }
      footer={
        <StepAction
          label="Save"
          loading={saving}
          disabled={!!reason || n === 0 || !form}
          reason={reason}
          onPress={() => void save()}
        />
      }
    >
      {loadError && !form ? (
        <ErrorState title="We couldn't load your profile" message={loadError} onRetry={reload} />
      ) : loading || !form || !pro ? (
        <Bones label="Loading your profile">
          {[88, 64, 56, 112].map((w) => (
            <View key={w} style={styles.skSection}>
              <Bone width={w} height={space[20]} />
              <Bone width={120} height={space[12] + space[2]} />
              <Bone height={space[48] + space[4]} />
              <Bone width={160} height={space[12] + space[2]} />
              <Bone height={space[48] + space[4]} />
            </View>
          ))}
        </Bones>
      ) : (
        <>
          {failed ? (
            <Banner
              tone="danger"
              urgent
              title="We couldn't save your changes. They're still here. Try again."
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
              title={`You've saved many changes in a short time. Try again in ${rate.minutes} ${rate.minutes === 1 ? 'minute' : 'minutes'}.`}
            />
          ) : null}
          {noMain ? (
            <Banner
              tone="warning"
              title="Your main category is no longer offered on Tatva"
              message="Choose a new main category so homeowners can find you."
              action={
                <Button
                  label="Choose a category"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => go('/onboarding/pro/category?from=edit')}
                />
              }
            />
          ) : null}
          {pro.verification_status !== 'verified' ? (
            <Text variant="small" tone="secondary">
              Changes show on your profile once you&apos;re verified.
            </Text>
          ) : null}
          {missingItems.length ? (
            <FinishList
              title="Finish your profile"
              line="Complete profiles with recent projects are listed first in search."
              items={missingItems.map((m) => {
                const route = MISSING_ROUTE[m];
                return {
                  label: MISSING_LABEL[m],
                  later: MISSING_LATER[m],
                  onPress:
                    m === 'business_name'
                      ? () => refs.current.business_name?.focus()
                      : m === 'bio'
                        ? () => refs.current.bio?.focus()
                        : route
                          ? () => go(route)
                          : undefined,
                };
              })}
            />
          ) : null}
          <Section title="Identity">
            <ProfileImage pro={pro} offline={offline} onChanged={refresh} onPhase={setPhotoPhase} />
            <TextField
              ref={(r) => {
                refs.current.display_name = r;
              }}
              label="Display name"
              value={form.display_name}
              maxLength={80}
              readOnly={ro}
              error={errors.display_name}
              onChangeText={set('display_name')}
            />
            <TextField
              ref={(r) => {
                refs.current.business_name = r;
              }}
              label="Business or studio name"
              optional
              placeholder="Your business or studio"
              value={form.business_name}
              maxLength={120}
              readOnly={ro}
              error={errors.business_name}
              onChangeText={set('business_name')}
            />
          </Section>
          <Section title="About">
            <TextField
              ref={(r) => {
                refs.current.headline = r;
              }}
              label="Headline"
              optional
              placeholder="One line about your work"
              value={form.headline}
              readOnly={ro}
              error={errors.headline}
              onChangeText={set('headline')}
            />
            <View style={styles.counted}>
              <TextField
                ref={(r) => {
                  refs.current.bio = r;
                }}
                label="Bio"
                optional
                multiline
                placeholder="Tell homeowners how you work, in a few lines."
                value={form.bio}
                readOnly={ro}
                error={errors.bio}
                onChangeText={set('bio')}
              />
              <Text
                variant="caption"
                style={[styles.counter, form.bio.length > BIO_MAX ? styles.counterOver : undefined]}
                accessibilityLiveRegion={form.bio.length >= 380 ? 'polite' : 'none'}
              >
                {form.bio.length}/{BIO_MAX}
              </Text>
            </View>
          </Section>
          <Section title="Trade">
            <ListRow
              title="Categories"
              supporting={
                noMain
                  ? 'No main category'
                  : pro.categories
                      .map((c) => (c.id === pro.primary_category.id ? `${c.name} (main)` : c.name))
                      .join(', ')
              }
              trailing={
                <Button
                  label="Change"
                  variant="tertiary"
                  size="sm"
                  fullWidth={false}
                  accessibilityHint="Change categories"
                  onPress={() => go('/onboarding/pro/category?from=edit')}
                />
              }
            />
            <Stepper
              label="Years of experience"
              noun="years of experience"
              value={form.years_experience}
              min={0}
              max={70}
              disabled={ro}
              error={errors.years_experience}
              onChange={(v) => setForm({ ...form, years_experience: v })}
            />
            <Stepper
              label="Team size"
              noun="team size"
              value={form.team_size}
              min={1}
              max={10_000}
              disabled={ro}
              error={errors.team_size}
              onChange={(v) => setForm({ ...form, team_size: v })}
            />
          </Section>
          <Section title="Registration">
            <TextField
              ref={(r) => {
                refs.current.gstin = r;
              }}
              label="GSTIN"
              optional
              placeholder="15 characters"
              autoCapitalize="characters"
              maxLength={15}
              value={form.gstin}
              readOnly={ro}
              error={errors.gstin}
              onChangeText={(v) => set('gstin')(v.toUpperCase())}
              onBlur={checkGstin}
            />
            {needsCoa ? (
              <TextField
                ref={(r) => {
                  refs.current.coa_registration_no = r;
                }}
                label="Council of Architecture registration number"
                placeholder="Registration number"
                maxLength={40}
                value={form.coa_registration_no}
                readOnly={ro}
                helper="The title 'Architect' appears on your profile only after we check this number with the Council of Architecture. This is required by the Architects Act, 1972."
                error={errors.coa_registration_no}
                onChangeText={set('coa_registration_no')}
              />
            ) : null}
            <Text variant="caption" tone="tertiary">
              These numbers are never shown on your profile.
            </Text>
          </Section>
          <Section title="Service area">
            <ListRow
              title="Areas you serve"
              supporting={area || 'No areas yet'}
              trailing={
                <Button
                  label="Change"
                  variant="tertiary"
                  size="sm"
                  fullWidth={false}
                  accessibilityHint="Change service area"
                  onPress={() => go('/onboarding/pro/area?from=edit')}
                />
              }
            />
          </Section>
          <Section title="Services">
            {servicesListed === false ? (
              <ListRow
                title="Services you offer"
                supporting="No services are listed for your categories yet."
              />
            ) : (
              <ListRow
                title="Services you offer"
                supporting={summarise(pro.services.map((s) => s.name)) || 'None chosen yet'}
                trailing={
                  <Button
                    label="Change"
                    variant="tertiary"
                    size="sm"
                    fullWidth={false}
                    accessibilityHint="Change services"
                    onPress={() => go('/onboarding/pro/services?from=edit')}
                  />
                }
              />
            )}
          </Section>
        </>
      )}
      <Dialog
        visible={leave}
        title="Discard your changes?"
        body={leaveBody(n, photoBusy)}
        confirmLabel="Keep editing"
        cancelLabel="Discard"
        onConfirm={() => {
          pending.current = null;
          setLeave(false);
        }}
        onCancel={() => {
          setLeave(false);
          if (saved) setForm(saved);
          changedRef.current = 0;
          const go = pending.current;
          pending.current = null;
          go?.();
        }}
      />
    </ProScreen>
  );
}

function leaveBody(n: number, upload: boolean): string {
  const fields =
    n === 0
      ? ''
      : n === 1
        ? "You changed 1 field. It hasn't been saved."
        : `You changed ${n} fields. They haven't been saved.`;
  return [fields, upload ? 'Your photo upload will stop.' : ''].filter(Boolean).join(' ');
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap={16} style={styles.section}>
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </Stack>
  );
}

const styles = StyleSheet.create({
  section: { paddingTop: space[8] },
  skSection: { gap: space[8], paddingTop: space[8] },
  counted: { gap: space[4] },
  counter: { alignSelf: 'flex-end', color: color.textTertiary, fontVariant: ['tabular-nums'] },
  counterOver: { color: color.dangerText },
});
