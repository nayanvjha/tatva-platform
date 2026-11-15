import type { PortfolioIdeasTags, PortfolioImage, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { ApiError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { ideasApi } from '@/lib/ideas';
import { portfolioApi } from '@/lib/portfolio';
import { color } from '@/theme';
import { Switch } from '../Choice';
import { FilterChip } from '../Display';
import { Row, Stack } from '../Layout';
import { Select } from '../Select';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { InspirationTagsEditor } from './InspirationTagsEditor';

const ROOMS = (Object.keys(ROOM_LABEL) as RoomType[]).map((value) => ({
  value,
  label: ROOM_LABEL[value],
}));

/** The message for a failed tag save; the two 422s have their own words. */
export function tagError(err: unknown): string {
  if (err instanceof ApiError && err.code === 'STYLE_LIMIT') return IDEAS.styleLimit;
  if (err instanceof ApiError && err.code === 'STYLE_NOT_ACTIVE') return IDEAS.styleNotActive;
  return IDEAS.tagFailed;
}

/**
 * P-14 Ideas tagging (MB-4, prompt 60 section 60.2): in the project editor's Details step, while
 * `features.canvas` is on. Up to two styles from the active list ("n of 2"; the row is absent
 * while no style is active), the room in each photo, and Show in Ideas (on by default). Each
 * change saves at once (the Switch rule), so the editor's draft and leave logic is untouched.
 * The state is read from `GET .../ideas-tags`, never from the project detail older builds parse.
 */
export function IdeasTagging({
  projectId,
  images,
}: {
  projectId: string;
  images: readonly PortfolioImage[];
}) {
  const flags = useAppFlags();
  const [tags, setTags] = useState<PortfolioIdeasTags | null>(null);
  const [styles, setStyles] = useState<Style[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    void ideasApi.tags(projectId).then(setTags, () => setTags(null));
    void ideasApi.styles().then(
      (s) => setStyles(s.data),
      () => setStyles([]),
    );
  }, [projectId]);
  useEffect(() => {
    if (flags.canvas) load();
  }, [flags.canvas, load]);

  if (!flags.canvas || !tags) return null;

  async function save(key: string, run: () => Promise<unknown>, next: PortfolioIdeasTags) {
    const before = tags;
    setTags(next);
    setSaving(key);
    setError(null);
    try {
      await run();
    } catch (err) {
      setTags(before);
      setError(tagError(err));
    } finally {
      setSaving(null);
    }
  }

  const toggleStyle = (id: string) => {
    const on = tags.style_ids.includes(id);
    if (!on && tags.style_ids.length >= 2) {
      setError(IDEAS.styleLimit);
      return;
    }
    const style_ids = on ? tags.style_ids.filter((s) => s !== id) : [...tags.style_ids, id];
    void save('styles', () => portfolioApi.update(projectId, { style_ids }), {
      ...tags,
      style_ids,
    });
  };

  const roomOf = (imageId: string) => tags.images.find((i) => i.id === imageId)?.room_type ?? null;
  const setRoom = (imageId: string, room_type: RoomType) =>
    void save(
      `room:${imageId}`,
      () => portfolioApi.updateImage(projectId, imageId, { room_type }),
      {
        ...tags,
        images: [...tags.images.filter((i) => i.id !== imageId), { id: imageId, room_type }],
      },
    );

  return (
    <Stack gap={16}>
      <Switch
        label={IDEAS.showInIdeas}
        value={tags.show_in_ideas}
        saving={saving === 'show'}
        onChange={(show_in_ideas) =>
          void save('show', () => portfolioApi.update(projectId, { show_in_ideas }), {
            ...tags,
            show_in_ideas,
          })
        }
      />
      <Text variant="caption" tone="secondary">
        {IDEAS.showInIdeasHelp}
      </Text>
      {styles.length > 0 ? (
        <Stack gap={8}>
          <Row gap={8}>
            <Text variant="small" tone="secondary">
              {IDEAS.stylesTitle}
            </Text>
            <Text variant="caption" tone="tertiary" style={styles_.tabular}>
              {IDEAS.stylesCount(tags.style_ids.length)}
            </Text>
          </Row>
          <Row gap={8} wrap>
            {styles.map((s) => (
              <FilterChip
                key={s.id}
                label={s.name}
                selected={tags.style_ids.includes(s.id)}
                onPress={() => toggleStyle(s.id)}
              />
            ))}
          </Row>
        </Stack>
      ) : null}
      {/* EC-007: home type, budget and room size tags for the Ideas filters. */}
      <InspirationTagsEditor projectId={projectId} />
      {images.map((img, n) => (
        <Select
          key={img.id}
          label={IDEAS.photoRoomN(n + 1)}
          optional
          value={roomOf(img.id)}
          options={ROOMS}
          disabled={saving === `room:${img.id}`}
          onChange={(v) => setRoom(img.id, v as RoomType)}
        />
      ))}
      {error ? (
        <Text variant="caption" style={styles_.danger} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </Stack>
  );
}

const styles_ = StyleSheet.create({
  tabular: { fontVariant: ['tabular-nums'] },
  danger: { color: color.dangerText },
});
