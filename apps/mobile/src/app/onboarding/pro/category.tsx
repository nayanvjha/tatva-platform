import {
  CategoryList,
  ProfessionalSelf,
  ProfessionalUpdateResult,
  type Category,
} from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import {
  Armchair,
  BrickWall,
  ChevronDown,
  CircleAlert,
  Clock,
  DraftingCompass,
  FileText,
  Grid2x2,
  Hammer,
  HardHat,
  HouseWifi,
  LampCeiling,
  LayoutPanelLeft,
  PaintRoller,
  PanelTop,
  Shapes,
  Sofa,
  UserRound,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { Row, Stack } from '@/components/Layout';
import { BottomSheet, useToast } from '@/components/Overlays';
import {
  Bone,
  Bones,
  CategoryTile,
  LinkAction,
  RoleCard,
  SelectedChip,
  TileCell,
  TileGrid,
  ToneLine,
} from '@/components/pro/parts';
import { ProScreen, StepAction } from '@/components/pro/ProScreen';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Stepper } from '@/components/Stepper';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  categoryDraft,
  OFFLINE_CONTINUE,
  saveProblem,
  useProfessionalRole,
  useRateLimit,
} from '@/lib/pro-onboarding';
import { fieldErrors, saveStep, useProfessional } from '@/lib/professional';
import { trackProStep } from '@/lib/onboarding-events';
import { space } from '@/theme';

const MAX_ADDITIONAL = 3;
const GSTIN = /^[0-9]{2}[A-Z0-9]{13}$/;
const GSTIN_ERROR =
  "This GSTIN doesn't look right. A GSTIN has 15 characters. Check it or leave the field empty.";
const COA_HELP =
  "The title 'Architect' appears on your profile only after we check this number with the Council of Architecture. This is required by the Architects Act, 1972.";
const COA_ERROR = 'Enter your Council of Architecture registration number to continue.';

/** Lucide icons per category (pro-onboarding sheet); tiles without a fitting icon are text only. */
const ICON: Record<string, LucideIcon> = {
  'interior-designers': Sofa,
  contractors: HardHat,
  carpenters: Hammer,
  architects: DraftingCompass,
  electricians: Zap,
  furniture: Armchair,
  plumbers: Wrench,
  painters: PaintRoller,
  modular: LayoutPanelLeft,
  lighting: LampCeiling,
  flooring: Grid2x2,
  'false-ceiling': PanelTop,
  'civil-site': BrickWall,
  'home-automation': HouseWifi,
};

/**
 * P-02 Category and experience (pro-onboarding sheet). The first save creates the profile.
 * `?from=preview|edit` is edit mode: a plain title, "Save", then back with the toast "Saved".
 */
export default function CategoryStep() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  const edit = !!from;
  const toast = useToast();
  const offline = useOffline();
  const { forget } = useAuth();
  const role = useProfessionalRole();
  const rate = useRateLimit();
  const { pro, loading: proLoading, errorCode, reload } = useProfessional();
  const seen = useRef(new Map<string, string>());
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [primary, setPrimary] = useState<string | null>(null);
  const [additional, setAdditional] = useState<string[]>([]);
  const [othersOpen, setOthersOpen] = useState(false);
  const [years, setYears] = useState<number | null>(null);
  const [team, setTeam] = useState<number | null>(1);
  const [business, setBusiness] = useState('');
  const [gstin, setGstin] = useState('');
  const [coa, setCoa] = useState('');
  const [prefilled, setPrefilled] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [dropped, setDropped] = useState<string | null>(null);
  const [whyOpen, setWhyOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .request('/taxonomy/categories', { schema: CategoryList })
      .then((r) => {
        for (const c of r.data) seen.current.set(c.id, c.name);
        if (active) setCategories(r.data);
      })
      .catch(() => active && setLoadError(true));
    return () => {
      active = false;
    };
  }, [attempt]);

  // Saved answers first; a local draft kept when the session ended wins over them (Moment 3c).
  useEffect(() => {
    if (prefilled || proLoading) return;
    let active = true;
    void categoryDraft.read().then((draft) => {
      if (!active) return;
      setPrefilled(true);
      if (draft) {
        setPrimary(draft.primary);
        setAdditional(draft.additional);
        setYears(draft.years);
        setTeam(draft.team);
        setBusiness(draft.business);
        setGstin(draft.gstin);
        setCoa(draft.coa);
        return;
      }
      if (!pro) return;
      setPrimary(pro.primary_category.id);
      setAdditional(
        pro.categories.filter((c) => c.id !== pro.primary_category.id).map((c) => c.id),
      );
      setYears(pro.years_experience);
      setTeam(pro.team_size ?? 1);
      setBusiness(pro.business_name ?? '');
      setGstin(pro.gstin ?? '');
      setCoa(pro.coa_registration_no ?? '');
    });
    return () => {
      active = false;
    };
  }, [pro, proLoading, prefilled]);

  // A category no longer offered: the tile goes and the choice is cleared, with a banner.
  useEffect(() => {
    if (!categories || !prefilled) return;
    const live = new Set(categories.map((c) => c.id));
    const gone = [primary, ...additional].filter((id): id is string => !!id && !live.has(id));
    if (gone.length === 0) return;
    const name = seen.current.get(gone[0]!) ?? pro?.categories.find((c) => c.id === gone[0])?.name;
    setDropped(name ?? 'A category you chose');
    if (primary && !live.has(primary)) setPrimary(null);
    setAdditional((a) => a.filter((id) => live.has(id)));
  }, [categories, prefilled, primary, additional, pro]);

  const byId = new Map((categories ?? []).map((c) => [c.id, c]));
  const chosen = [primary, ...additional].filter(Boolean) as string[];
  const needsCoa = chosen.some((id) => byId.get(id)?.requires_registration === 'coa');
  const coaMissing = needsCoa && coa.trim() === '';

  function choosePrimary(id: string) {
    setPrimary(id);
    setDropped(null);
    // Choosing a main category that was among the others moves it.
    setAdditional((a) => a.filter((x) => x !== id));
  }

  function toggleAdditional(id: string) {
    if (additional.includes(id)) {
      setAdditional(additional.filter((a) => a !== id));
      setLimitHit(false);
    } else if (additional.length >= MAX_ADDITIONAL) {
      setLimitHit(true);
    } else {
      setAdditional([...additional, id]);
    }
  }

  function checkGstin() {
    const v = gstin.trim();
    setErrors((e) => {
      const next = { ...e };
      if (v && !GSTIN.test(v)) next.gstin = GSTIN_ERROR;
      else delete next.gstin;
      return next;
    });
  }

  async function save() {
    if (!primary || years === null) return;
    if (coaMissing) {
      setErrors((e) => ({ ...e, coa: COA_ERROR }));
      return;
    }
    if (gstin.trim() && !GSTIN.test(gstin.trim())) {
      setErrors((e) => ({ ...e, gstin: GSTIN_ERROR }));
      return;
    }
    setSaving(true);
    setFailed(false);
    setErrors({});
    const fields = {
      years_experience: years,
      team_size: team ?? undefined,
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
      await categoryDraft.clear();
      if (edit) {
        toast('Saved');
        router.back();
        return;
      }
      trackProStep('category', {
        category_id: primary,
        additional_category_count: additional.length,
      });
      await saveStep('P-03');
      router.push('/onboarding/pro/area');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'COA_REQUIRED') {
        setErrors({ coa: COA_ERROR });
      } else if (err instanceof ApiError && err.code === 'CATEGORY_INACTIVE') {
        setAttempt((a) => a + 1);
      } else {
        const byField = fieldErrors(err);
        const problem = saveProblem(err);
        if (Object.keys(byField).length > 0) setErrors(byField);
        else if (problem.kind === 'rate') rate.start(problem.minutes);
        else if (problem.kind === 'role') role.markRefused();
        else if (problem.kind === 'session') {
          await categoryDraft.save({
            primary,
            additional,
            years,
            team,
            business,
            gstin,
            coa,
          });
          await forget();
          router.replace('/sign-in');
        } else setFailed(true);
      }
    } finally {
      setSaving(false);
    }
  }

  const frame = {
    progress: edit ? undefined : { step: 2, label: 'Category' },
    appBarTitle: edit ? 'Categories' : undefined,
  };
  const head = (
    <Text variant="title1" accessibilityRole="header">
      What do you do?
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
  if (loadError) {
    return (
      <ProScreen {...frame}>
        {head}
        <ErrorState
          title="We couldn't load the categories"
          message="Check your connection and try again."
          onRetry={() => {
            setLoadError(false);
            setAttempt((a) => a + 1);
          }}
        />
      </ProScreen>
    );
  }
  if (categories && categories.length === 0) {
    return (
      <ProScreen {...frame}>
        {head}
        <EmptyState
          icon={Shapes}
          title="Categories aren't available right now"
          body="Try again in a few minutes."
          action={
            <Button
              label="Try again"
              size="md"
              fullWidth={false}
              onPress={() => setAttempt((a) => a + 1)}
            />
          }
        />
      </ProScreen>
    );
  }

  const loading = proLoading || categories === null || !prefilled;
  const reason = loading
    ? 'Loading categories'
    : offline
      ? OFFLINE_CONTINUE
      : rate.limited
        ? `You can save again in ${rate.minutes} ${rate.minutes === 1 ? 'minute' : 'minutes'}.`
        : !primary
          ? 'Choose a main category to continue'
          : years === null
            ? 'Add your years of experience to continue'
            : coaMissing
              ? COA_ERROR
              : null;
  const others = (categories ?? []).filter((c) => c.id !== primary);
  const ro = saving;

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
      {failed ? (
        <Banner
          tone="danger"
          title="We couldn't save your answers. They're still here. Try again."
          urgent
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
      {dropped ? (
        <Banner
          tone="warning"
          title={`${dropped} is no longer offered. Choose another category.`}
        />
      ) : null}
      {head}
      <Stack gap={12}>
        <Text variant="label">Your main category</Text>
        {loading ? (
          <Bones label="Loading categories">
            <View style={styles.grid}>
              {Array.from({ length: 8 }, (_, i) => (
                <TileCell key={i}>
                  <Bone height={space[64]} />
                </TileCell>
              ))}
            </View>
          </Bones>
        ) : (
          <TileGrid label="Your main category">
            {categories.map((c) => (
              <TileCell key={c.id}>
                <CategoryTile
                  label={c.name}
                  icon={ICON[c.slug]}
                  selected={primary === c.id}
                  disabled={ro}
                  onPress={() => choosePrimary(c.id)}
                />
              </TileCell>
            ))}
          </TileGrid>
        )}
      </Stack>
      {loading ? null : (
        <>
          <Stack gap={12}>
            <Row justify="space-between">
              <Text variant="label">Other categories (optional)</Text>
              {additional.length ? (
                <Text variant="caption" tone="tertiary" accessibilityLiveRegion="polite">
                  {additional.length} of 3 added
                </Text>
              ) : null}
            </Row>
            {limitHit && additional.length >= MAX_ADDITIONAL ? (
              <ToneLine
                icon={CircleAlert}
                text="You can add up to 3 more categories. Remove one to choose another."
              />
            ) : (
              <Text variant="caption" tone="tertiary">
                Add up to 3 more.
              </Text>
            )}
            {additional.length ? (
              <Row gap={8} wrap>
                {additional.map((id) => (
                  <SelectedChip
                    key={id}
                    label={byId.get(id)?.name ?? ''}
                    disabled={ro}
                    onRemove={() => toggleAdditional(id)}
                  />
                ))}
              </Row>
            ) : null}
            {othersOpen ? (
              <TileGrid label="Other categories, optional, up to 3" multi>
                {others.map((c) => (
                  <TileCell key={c.id}>
                    <CategoryTile
                      multi
                      label={c.name}
                      icon={ICON[c.slug]}
                      selected={additional.includes(c.id)}
                      disabled={ro}
                      onPress={() => toggleAdditional(c.id)}
                    />
                  </TileCell>
                ))}
              </TileGrid>
            ) : (
              <LinkAction
                label="Add other categories"
                icon={ChevronDown}
                onPress={() => setOthersOpen(true)}
              />
            )}
          </Stack>
          {needsCoa ? (
            <Stack gap={8}>
              <TextField
                label="Council of Architecture registration number"
                value={coa}
                maxLength={40}
                readOnly={ro}
                error={errors.coa}
                onChangeText={(v) => {
                  setCoa(v);
                  if (v.trim()) setErrors(({ coa: _c, ...rest }) => rest);
                }}
              />
              <Text variant="caption" tone="tertiary">
                {COA_HELP}
              </Text>
              <LinkAction label="Why we ask" onPress={() => setWhyOpen(true)} />
            </Stack>
          ) : null}
          <Stack gap={16}>
            <Stepper
              label="Years of experience"
              noun="years of experience"
              value={years}
              min={0}
              max={70}
              disabled={ro}
              onChange={(v) => setYears(v === null ? null : Math.min(70, v))}
            />
            <Stepper
              label="Team size"
              noun="team size"
              value={team}
              min={1}
              max={10_000}
              helper="Include yourself."
              disabled={ro}
              onChange={setTeam}
            />
            <TextField
              label="Business or studio name"
              optional
              value={business}
              maxLength={120}
              readOnly={ro}
              onChangeText={setBusiness}
            />
            <TextField
              label="GSTIN"
              optional
              autoCapitalize="characters"
              value={gstin}
              maxLength={15}
              readOnly={ro}
              helper="Never shown on your profile."
              error={errors.gstin}
              onChangeText={(v) => setGstin(v.toUpperCase())}
              onBlur={checkGstin}
            />
          </Stack>
        </>
      )}
      <BottomSheet
        visible={whyOpen}
        onClose={() => setWhyOpen(false)}
        title="About the Architect title"
        footer={
          <Button label="Got it" variant="secondary" size="md" onPress={() => setWhyOpen(false)} />
        }
      >
        <Text variant="small" tone="secondary">
          {COA_HELP}
        </Text>
        <View>
          <ListRow
            icon={FileText}
            title="What we check"
            supporting="Your registration number and the name on the Council's register."
          />
          <ListRow
            icon={Clock}
            title="When"
            supporting="During verification, by a member of Tatva's team."
          />
          <ListRow
            icon={UserRound}
            title="What homeowners see"
            supporting="The Architect title after the check. Your number is never shown."
          />
        </View>
      </BottomSheet>
    </ProScreen>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
