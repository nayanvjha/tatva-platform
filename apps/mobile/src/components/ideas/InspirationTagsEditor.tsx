import { INSPIRATION_LABEL, InspirationBands, type UpdatePortfolioProject } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import { Select } from '@/components/Select';
import { Stack } from '@/components/Layout';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { portfolioApi } from '@/lib/portfolio';

/** EC-007: words for the three inspiration tags (spec 2.2 rules: words only, no figures). */
export const BANDS_COPY = {
  title: 'Help homeowners find this project',
  help: 'Optional. Ideas filters show only projects you tag; untagged projects never appear in them.',
  homeType: 'Home type',
  budget: 'Budget',
  roomSize: 'Room size',
  none: 'Not tagged',
  failed: "We couldn't save that. Try again.",
} as const;

const options = (labels: Record<string, string>) => [
  { value: '', label: BANDS_COPY.none },
  ...Object.entries(labels).map(([value, label]) => ({ value, label })),
];

type Key = 'home_type' | 'budget' | 'room_size';
const FIELD = {
  home_type: 'home_type_band',
  budget: 'budget_band',
  room_size: 'room_size_band',
} as const satisfies Record<Key, keyof UpdatePortfolioProject>;

/**
 * EC-007: a professional's home type, budget and room size tags for one project, saved at once
 * like the other Ideas tags. Read from its own route so installed builds are unaffected.
 */
export function InspirationTagsEditor({ projectId }: { projectId: string }) {
  const [bands, setBands] = useState<InspirationBands | null>(null);
  const [saving, setSaving] = useState<Key | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .request(
        `/professionals/me/portfolio-projects/${encodeURIComponent(projectId)}/inspiration-tags`,
        {
          schema: InspirationBands,
        },
      )
      .then((b) => live && setBands(b))
      .catch(() => live && setBands(null));
    return () => {
      live = false;
    };
  }, [projectId]);
  if (!bands) return null;

  const set = async (key: Key, raw: string) => {
    const value = raw === '' ? null : raw;
    const before = bands;
    setBands({ ...bands, [key]: value });
    setSaving(key);
    setError(false);
    try {
      await portfolioApi.update(projectId, { [FIELD[key]]: value });
    } catch {
      setBands(before);
      setError(true);
    } finally {
      setSaving(null);
    }
  };

  return (
    <Stack gap={8}>
      <Text variant="small" tone="secondary">
        {BANDS_COPY.title}
      </Text>
      <Text variant="caption" tone="tertiary">
        {BANDS_COPY.help}
      </Text>
      <Select
        label={BANDS_COPY.homeType}
        optional
        value={bands.home_type ?? ''}
        options={options(INSPIRATION_LABEL.home_type)}
        disabled={saving === 'home_type'}
        onChange={(v) => void set('home_type', v)}
      />
      <Select
        label={BANDS_COPY.budget}
        optional
        value={bands.budget ?? ''}
        options={options(INSPIRATION_LABEL.budget)}
        disabled={saving === 'budget'}
        onChange={(v) => void set('budget', v)}
      />
      <Select
        label={BANDS_COPY.roomSize}
        optional
        value={bands.room_size ?? ''}
        options={options(INSPIRATION_LABEL.room_size)}
        disabled={saving === 'room_size'}
        onChange={(v) => void set('room_size', v)}
      />
      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {BANDS_COPY.failed}
        </Text>
      ) : null}
    </Stack>
  );
}
