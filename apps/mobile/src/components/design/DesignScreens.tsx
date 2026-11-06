import type { AdaptResultV2, DesignSceneV2, RoomType } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { formatMm, quantities } from '@tatva/design';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card, Disclosure, Divider, FilterChip, ListRow } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { TextField } from '@/components/TextField';
import { Text } from '@/components/Text';
import { ApiError } from '@/lib/api';
import { useCopyLink } from '@/lib/copy-link';
import { designApi, shareLink, useLoad } from '@/lib/design';
import { space } from '@/theme';
import { CORNER_LABEL, DS, READINESS_LABEL, STATE_LABEL, saveErrorText } from './copy';
import { Findings } from './Findings';
import { PlanView } from './PlanView';
import { RoomForm } from './RoomForm';

const ROOMS: RoomType[] = [
  'bedroom',
  'master_bedroom',
  'kids_bedroom',
  'living',
  'study',
  'dining',
];

/** DS-01: the member's room designs. */
export function DesignProjectsScreen() {
  const { data, error, reload } = useLoad(() => designApi.list(), 'list');
  return (
    <PushedScreen title={DS.listTitle}>
      <Text variant="eyebrow" tone="tertiary">
        {DS.preview}
      </Text>
      <Text variant="body" tone="secondary">
        {DS.listLead}
      </Text>
      <Button label={DS.newProject} onPress={() => router.push('/design/new')} />
      {error ? (
        <ErrorState
          title="Couldn't load your designs"
          message="Check your connection and try again."
          onRetry={reload}
        />
      ) : null}
      {!data && !error ? <Skeleton lines={3} /> : null}
      {data && data.items.length === 0 ? (
        <Text variant="small" tone="tertiary">
          {DS.empty}
        </Text>
      ) : null}
      {data?.items.map((p) => (
        <ListRow
          key={p.id}
          title={p.title}
          supporting={`${ROOM_LABEL[p.room_type]} · ${p.readiness ? READINESS_LABEL[p.readiness] : 'Room size needed'}${p.errors ? ` · ${p.errors} to fix` : ''}`}
          onPress={() => router.push(`/design/${p.id}`)}
        />
      ))}
    </PushedScreen>
  );
}

/** DS-02: name the room and say which kind it is; dimensions can come later. */
export function NewDesignProject({ ideaId }: { ideaId?: string }) {
  const [title, setTitle] = useState('');
  const [room, setRoom] = useState<RoomType>('bedroom');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    if (!title.trim()) {
      setError('Give the room a name');
      return;
    }
    setSaving(true);
    try {
      const p = await designApi.create({
        title: title.trim(),
        room_type: room,
        source_idea_id: ideaId ?? null,
      });
      router.replace(`/design/${p.id}`);
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'DESIGN_LIMIT_REACHED'
          ? 'You have reached the number of room designs for now.'
          : "Couldn't create it. Try again.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <PushedScreen title={DS.newProject}>
      {ideaId ? (
        <Banner
          tone="info"
          title="Starting from an idea"
          message="The idea's styles and finishes guide the layout. Its sizes are never copied: your room's sizes are used."
        />
      ) : null}
      <TextField
        label={DS.title}
        value={title}
        onChangeText={setTitle}
        maxLength={80}
        error={error}
        testID="design-title"
      />
      <Text variant="label">{DS.roomType}</Text>
      <View style={styles.chips}>
        {ROOMS.map((r) => (
          <FilterChip
            key={r}
            single
            label={ROOM_LABEL[r]}
            selected={room === r}
            onPress={() => setRoom(r)}
          />
        ))}
      </View>
      <Text variant="caption" tone="tertiary">
        {DS.bedroomsOnly}
      </Text>
      <Button
        label={DS.create}
        loading={saving}
        loadingLabel="Creating"
        onPress={() => void create()}
      />
    </PushedScreen>
  );
}

/**
 * DS-03: one room project. Room size with its measurement state, then "Adapt to my room" (rule
 * based candidates the person picks from), then the editor; share and quantities at the end.
 */
export function DesignProjectScreen({ id }: { id: string }) {
  const { data: project, error, reload, setData } = useLoad(() => designApi.get(id), id);
  const [editingRoom, setEditingRoom] = useState(false);
  const [saving, setSaving] = useState(false);
  const [adapt, setAdapt] = useState<AdaptResultV2 | null>(null);
  const [adapting, setAdapting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const copy = useCopyLink();

  if (error)
    return (
      <PushedScreen title={DS.listTitle}>
        <ErrorState
          title="Couldn't open this design"
          message="It may have been deleted."
          onRetry={reload}
        />
      </PushedScreen>
    );
  if (!project)
    return (
      <PushedScreen title={DS.listTitle}>
        <Skeleton lines={4} />
      </PushedScreen>
    );

  const saveScene = async (scene: DesignSceneV2, then?: () => void) => {
    setSaving(true);
    try {
      const saved = await designApi.save(project.id, project.version, scene);
      setData(saved);
      setEditingRoom(false);
      setAdapt(null);
      then?.();
    } catch (e) {
      setNotice(e instanceof ApiError ? saveErrorText(e.code, e.details) : saveErrorText(null));
    } finally {
      setSaving(false);
    }
  };

  const runAdapt = async () => {
    setAdapting(true);
    try {
      const out = await designApi.adapt(project.id);
      setAdapt(out);
      if (!out.candidates.length) setNotice(DS.bedroomsOnly);
    } catch {
      setNotice("Couldn't lay out the room. Try again.");
    } finally {
      setAdapting(false);
    }
  };

  const share = async (on: boolean) => {
    try {
      const r = await designApi.share(project.id, on ? 'link' : 'private');
      setToken(r.token);
      setData({ ...project, visibility: r.visibility });
      if (r.token) await copy(shareLink(r.token));
    } catch {
      setNotice("Couldn't change sharing. Try again.");
    }
  };

  const scene = project.scene;
  const room = scene?.room;
  return (
    <PushedScreen title={project.title}>
      {notice ? <Banner tone="warning" title={notice} onDismiss={() => setNotice(null)} /> : null}
      {project.attribution ? (
        <Text variant="caption" tone="tertiary" testID="attribution">
          {project.attribution.line}
        </Text>
      ) : null}

      <View style={styles.group}>
        <Text variant="title3">{DS.room}</Text>
        {room && !editingRoom ? (
          <Card>
            <Text variant="body" testID="room-summary">
              {formatMm(room.width.value_mm)} × {formatMm(room.depth.value_mm)}, ceiling{' '}
              {formatMm(room.ceiling_height.value_mm)}
            </Text>
            <Text variant="caption" tone="tertiary">
              {STATE_LABEL[room.width.state]} (± {room.width.uncertainty_mm} mm) ·{' '}
              {room.openings.length} openings
            </Text>
            {room.notches.length ? (
              <Text variant="caption" tone="tertiary" testID="room-shape-summary">
                {DS.lShape}, cut out at{' '}
                {room.notches
                  .map(
                    (n) =>
                      `${CORNER_LABEL[n.corner].toLowerCase()} (${formatMm(n.width.value_mm)} × ${formatMm(n.depth.value_mm)})`,
                  )
                  .join(', ')}
              </Text>
            ) : null}
            <Button
              label={DS.editRoom}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => setEditingRoom(true)}
            />
          </Card>
        ) : (
          <>
            {!room ? (
              <Text variant="small" tone="secondary">
                {DS.noRoomYet}
              </Text>
            ) : null}
            <RoomForm
              scene={scene}
              name={project.title}
              roomType={project.room_type}
              saving={saving}
              onSave={(s) => void saveScene(s)}
            />
          </>
        )}
      </View>

      {scene ? (
        <>
          <Divider />
          {scene.objects.length ? (
            <PlanView scene={scene} report={project.validation} interactive={false} />
          ) : null}
          <Button
            label={DS.adapt}
            variant={scene.objects.length ? 'secondary' : 'primary'}
            loading={adapting}
            loadingLabel={DS.adapting}
            onPress={() => void runAdapt()}
          />
          {scene.objects.length ? (
            <Button
              label={DS.openEditor}
              onPress={() => router.push(`/design/${project.id}/edit`)}
            />
          ) : null}
          {adapt ? (
            <View style={styles.group} testID="candidates">
              <Text variant="caption" tone="tertiary">
                {DS.ruleBased}
              </Text>
              {adapt.candidates.map((c) => (
                <Card key={c.strategy}>
                  <Text variant="title3">{c.title}</Text>
                  <Text variant="small" tone="secondary">
                    {c.intent}
                  </Text>
                  <PlanView
                    scene={c.scene}
                    report={c.validation}
                    interactive={false}
                    maxHeight={260}
                  />
                  <Text variant="caption" tone="tertiary">
                    {c.validation.errors} to fix · {c.validation.warnings} to check
                    {c.unplaced.length
                      ? ` · Could not fit: ${c.unplaced.join(', ').replace('_', ' ')}`
                      : ''}
                  </Text>
                  <Disclosure title={DS.whyPieces}>
                    {c.picks.map((p) => (
                      <Text key={p.object_id} variant="caption" tone="secondary">
                        {c.scene.objects.find((o) => o.id === p.object_id)?.label}:{' '}
                        {p.signals.map((s) => s.reason).join('; ')}
                      </Text>
                    ))}
                  </Disclosure>
                  <Button
                    label={DS.useLayout}
                    size="md"
                    loading={saving}
                    onPress={() =>
                      void saveScene(c.scene, () => router.push(`/design/${project.id}/edit`))
                    }
                  />
                </Card>
              ))}
            </View>
          ) : null}

          {project.validation ? (
            <>
              <Divider />
              <Findings report={project.validation} />
            </>
          ) : null}

          <Divider />
          <Disclosure title={DS.quantities}>
            {quantities(scene).map((q) => (
              <Text key={q.id} variant="caption" tone="secondary">
                {q.item}: {q.quantity} {q.unit} ({q.formula})
                {q.depends_on_state ? ` · ${STATE_LABEL[q.depends_on_state]}` : ''}
              </Text>
            ))}
            <Text variant="caption" tone="tertiary">
              {DS.noRates}
            </Text>
          </Disclosure>

          <Divider />
          {project.visibility === 'link' ? (
            <View style={styles.group}>
              {token ? (
                <Text variant="caption" tone="secondary" selectable testID="share-link">
                  {shareLink(token)}
                </Text>
              ) : null}
              <Button
                label={DS.stopSharing}
                variant="secondary"
                onPress={() => void share(false)}
              />
            </View>
          ) : (
            <Button label={DS.share} variant="secondary" onPress={() => void share(true)} />
          )}
        </>
      ) : null}
    </PushedScreen>
  );
}

/** DS-05: a link holder's read-only view (no owner identity, no history). */
export function SharedDesignScreen({ token }: { token: string }) {
  const { data, error, reload } = useLoad(() => designApi.shared(token), token);
  return (
    <PushedScreen title={DS.sharedTitle}>
      {error ? (
        <ErrorState
          title="This link doesn't work"
          message="The owner may have stopped sharing it."
          onRetry={reload}
        />
      ) : null}
      {!data && !error ? <Skeleton lines={3} /> : null}
      {data ? (
        <>
          <Text variant="title2">{data.title}</Text>
          <Text variant="caption" tone="tertiary">
            {DS.sharedNote}
          </Text>
          {data.attribution ? (
            <Text variant="caption" tone="tertiary">
              {data.attribution.line}
            </Text>
          ) : null}
          <PlanView scene={data.scene} report={data.validation} interactive={false} />
          <Findings report={data.validation} />
        </>
      ) : null}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  group: { gap: space[12] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
