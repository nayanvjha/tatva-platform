import type {
  AdminAiProvider,
  AdminFeatureFlag,
  FeatureNeed,
  FeatureSource,
  FeatureState,
  FlagEnv,
} from '@tatva/contracts';
import { CircleCheck, CircleDashed, CircleSlash, type LucideIcon } from 'lucide-react';
import { StatusPill, type Tone } from '@/components/ui/Status';
import type { Column } from '@/components/ui/DataTable';
import { shortDate, timeOfDay } from '@/lib/admin-list';

/** Feature status words (EC-A-01, EC-A-10; spec 7.5 for "Missing: ..."). PROPOSED. */
export const FEATURES_COPY = {
  eyebrow: 'Ecosystem',
  title: 'Feature status',
  here: (env: FlagEnv) => `This environment: ${ENV_LABEL[env]}`,
  intro:
    'Every feature has one switch in the central registry. Local and staging start ON, production starts OFF until the founder signs off. ON never skips consent, limits or security.',
  change:
    'To change a switch, run settings:set features.flags with a reason. Each change is written to the audit log.',
  caption: 'Features, in registry order',
  providersTitle: 'AI providers',
  providersCaption: 'AI providers: whether a key is set, never the key',
  providersLine:
    'Keys are set as environment variables. This page only says whether one is present.',
  failed: "We couldn't load feature status.",
  none: 'None',
  yes: 'Yes',
  no: 'No',
  noKeyNeeded: 'No key needed',
  never: 'No change recorded',
} as const;

export const ENV_LABEL: Record<FlagEnv, string> = {
  local: 'Local development',
  test: 'Automated tests',
  staging: 'Staging',
  production: 'Production',
};

const STATE: Record<FeatureState, { tone: Tone; icon: LucideIcon; label: string }> = {
  on: { tone: 'success', icon: CircleCheck, label: 'On' },
  off: { tone: 'neutral', icon: CircleSlash, label: 'Off' },
  not_set_up: { tone: 'warning', icon: CircleDashed, label: 'Not set up yet' },
};

/** Why a flag is in its state, in plain words. */
export const SOURCE_LABEL: Record<FeatureSource, string> = {
  not_built: 'Not built yet',
  follows: 'Follows another feature',
  override: 'Staff override',
  environment: 'Environment default',
  switch: 'Stored switch',
  sub_switch: 'Sub-switch, on unless overridden',
  requires: 'Needs a feature that is off',
};

/** Spec 7.5: what staff see when a feature is ON but cannot work yet. */
export const NEED_LABEL: Record<FeatureNeed, string> = {
  ai_key: 'Missing: AI provider key (Gemini) and its adapter',
  rate_source: 'Missing: rate source (SD-12)',
  vastu_source: 'Missing: Vastu rule source (SD-13)',
};

export function FeatureStatePill({ state }: { state: FeatureState }) {
  const s = STATE[state];
  return <StatusPill tone={s.tone} icon={s.icon} label={s.label} />;
}

const onOff = (v: boolean) => (v ? 'On' : 'Off');

export function flagColumns(byId: Map<string, string>): Column<AdminFeatureFlag>[] {
  return [
    {
      key: 'feature',
      label: 'Feature',
      wrap: true,
      render: (f) => (
        <>
          <span>{f.title}</span>
          <br />
          <span className="t-small">{f.note}</span>
        </>
      ),
    },
    { key: 'area', label: 'Area', wide: true, render: (f) => f.area },
    {
      key: 'here',
      label: 'Here now',
      render: (f) => (
        <>
          <FeatureStatePill state={f.here.state} />
          {f.here.missing.map((m) => (
            <span key={m} className="t-small">
              <br />
              {NEED_LABEL[m]}
            </span>
          ))}
        </>
      ),
    },
    {
      key: 'why',
      label: 'Why',
      wrap: true,
      render: (f) => whyText(f, byId),
    },
    { key: 'local', label: 'Local', render: (f) => onOff(f.defaults.local) },
    { key: 'staging', label: 'Staging', render: (f) => onOff(f.defaults.staging) },
    { key: 'production', label: 'Production', render: (f) => onOff(f.defaults.production) },
    {
      key: 'change',
      label: 'Last change',
      wide: true,
      wrap: true,
      render: (f) =>
        f.last_change
          ? `${shortDate(f.last_change.at)}, ${timeOfDay(f.last_change.at)}: ${f.last_change.actor ?? ''}${f.last_change.reason ? `, "${f.last_change.reason}"` : ''}`
          : FEATURES_COPY.never,
    },
  ];
}

/** The "Why" cell: the source, plus the feature it follows or needs. */
export function whyText(f: AdminFeatureFlag, byId: Map<string, string>): string {
  const base = SOURCE_LABEL[f.here.source];
  if (f.here.source === 'follows' && f.follows) return `${base}: ${byId.get(f.follows)}`;
  if (f.here.source === 'requires' && f.requires.length > 0)
    return `${base}: ${f.requires.map((r) => byId.get(r)).join(', ')}`;
  if (f.here.source === 'override') return `${base} (${onOff(f.override === true)})`;
  return base;
}

export function providerColumns(): Column<AdminAiProvider>[] {
  return [
    { key: 'name', label: 'Provider', render: (p) => PROVIDER_LABEL[p.name] ?? p.name },
    {
      key: 'key',
      label: 'Key set',
      render: (p) =>
        p.key_configured === null
          ? FEATURES_COPY.noKeyNeeded
          : p.key_configured
            ? FEATURES_COPY.yes
            : FEATURES_COPY.no,
    },
    {
      key: 'built',
      label: 'Adapter built',
      render: (p) => (p.adapter_built ? FEATURES_COPY.yes : FEATURES_COPY.no),
    },
    {
      key: 'allowed',
      label: 'May run here',
      render: (p) => (p.allowed_here ? FEATURES_COPY.yes : FEATURES_COPY.no),
    },
    {
      key: 'used',
      label: 'Routes using it',
      wrap: true,
      render: (p) => (p.used_by.length > 0 ? p.used_by.join(', ') : FEATURES_COPY.none),
    },
  ];
}

export const PROVIDER_LABEL: Record<string, string> = {
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  fake: 'Fake (automated tests only)',
};
