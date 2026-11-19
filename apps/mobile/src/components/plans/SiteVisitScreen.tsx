import type { SiteVisitDetail } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Switch, View } from 'react-native';
import { Button } from '@/components/Button';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { ApiError } from '@/lib/api';
import { pickRoomPhoto } from '@/lib/room-photo';
import {
  differenceOf,
  progressWords,
  readLength,
  sendBlocker,
  siteVisitApi,
  type VisitDraft,
  visitDrafts,
} from '@/lib/site-visit';
import { uploadFile } from '@/lib/upload';
import { color, radius, space } from '@/theme';

/**
 * BF-141 running DS-055 item 3 and BF-141 item 7: the professional records a site visit for one
 * plan version. One wall at a time: the drawn length greyed beside a large number field (mm, or
 * feet and inches), at least one photo, an optional note, then "Next wall". The difference shows
 * after entry, in the warning colour when outside the tolerance. Drafts stay on the phone until
 * sent; a failed photo keeps the measurement and offers "Try the photo again". Phone checks are the
 * founder's walks on the iPhone (TestFlight) and the low-end Android phone, never a simulator.
 */
type PhotoState = 'waiting' | 'uploading' | 'sent' | 'failed';

export function SiteVisitScreen({ visitId }: { visitId: string }) {
  const [detail, setDetail] = useState<SiteVisitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<VisitDraft>({});
  const [index, setIndex] = useState(0);
  const [text, setText] = useState('');
  const [feet, setFeet] = useState(false);
  const [photoState, setPhotoState] = useState<Record<string, PhotoState>>({});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const d = await siteVisitApi.detail(visitId);
        const saved = await visitDrafts.read(visitId);
        const merged: VisitDraft = { ...saved };
        for (const m of d.measurements)
          merged[m.element_id] ??= {
            element_id: m.element_id,
            measured_mm: m.measured_mm,
            note: m.note ?? '',
            photo_file_ids: m.photo_file_ids,
            pending: [],
          };
        if (!live) return;
        setError(null);
        setDraft(merged);
        setDetail(d);
      } catch (e) {
        if (!live) return;
        setError(
          e instanceof ApiError && e.status === 410
            ? 'This visit request has expired. Your notes stay on this phone.'
            : e instanceof ApiError && e.status === 404
              ? 'Site visits are not switched on yet.'
              : 'The visit could not be opened. Check your connection and try again.',
        );
      }
    })();
    return () => {
      live = false;
    };
  }, [visitId, attempt]);

  const update = (next: VisitDraft) => {
    setDraft(next);
    visitDrafts.write(visitId, next);
  };

  if (error)
    return (
      <ErrorState title="Site visit" message={error} onRetry={() => setAttempt((a) => a + 1)} />
    );
  if (!detail)
    return (
      <PushedScreen title="Site visit">
        <Text>Opening the visit</Text>
      </PushedScreen>
    );
  const walls = detail.walls;
  const wall = walls[Math.min(index, walls.length - 1)]!;
  const entry = draft[wall.wall_id] ?? {
    element_id: wall.wall_id,
    measured_mm: null,
    note: '',
    photo_file_ids: [],
    pending: [],
  };
  const measured = readLength(text, feet) ?? entry.measured_mm;
  const diff =
    measured !== null ? differenceOf(wall.drawn_mm, measured, detail.limits.tolerance_mm) : null;
  const blocker = sendBlocker(draft, detail.limits.photos_min_per_wall);

  const addPhoto = async () => {
    const picked = await pickRoomPhoto('camera');
    if (!picked || picked === 'denied') return;
    const key = picked.uri;
    const pending = { ...entry, pending: [...entry.pending, key] };
    update({ ...draft, [wall.wall_id]: pending });
    setPhotoState((s) => ({ ...s, [key]: 'uploading' }));
    try {
      const up = await uploadFile(picked, 'site_photo');
      setPhotoState((s) => ({ ...s, [key]: 'sent' }));
      update({
        ...draft,
        [wall.wall_id]: {
          ...pending,
          pending: pending.pending.filter((p) => p !== key),
          photo_file_ids: [...pending.photo_file_ids, up.fileId],
        },
      });
    } catch {
      setPhotoState((s) => ({ ...s, [key]: 'failed' }));
    }
  };

  const next = () => {
    const value = readLength(text, feet);
    if (value !== null) update({ ...draft, [wall.wall_id]: { ...entry, measured_mm: value } });
    setText('');
    setIndex((i) => Math.min(i + 1, walls.length - 1));
  };

  const send = async () => {
    setBusy(true);
    try {
      await siteVisitApi.save(visitId, draft);
      const done = await siteVisitApi.submit(visitId);
      visitDrafts.clear(visitId);
      setSaid(
        `Sent. ${done.verified_count} wall${done.verified_count === 1 ? '' : 's'} matched, ${done.outside_count} outside the tolerance.`,
      );
    } catch {
      setSaid('Not sent: your measurements stay on this phone. Try again when you have signal.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PushedScreen
      title={`Site visit: ${detail.plan_title}`}
      footer={
        <Button
          label={busy ? 'Sending' : 'Send the measurements'}
          onPress={() => void send()}
          disabled={Boolean(blocker) || busy}
          {...(blocker ? { reason: blocker } : {})}
        />
      }
    >
      <Text variant="caption" tone="secondary">
        Version {detail.visit.version}, asked by {detail.owner_first_name}.{' '}
        {progressWords(draft, walls.length)}
      </Text>
      <Text variant="title3">
        Wall {index + 1} of {walls.length}
        {wall.rooms.length ? `: ${wall.rooms.join(' and ')}` : ''}
      </Text>
      <Text tone="secondary">Drawn: {wall.drawn_mm.toLocaleString('en-IN')} mm</Text>
      <View style={styles.row}>
        <Text>Use feet and inches</Text>
        <Switch value={feet} onValueChange={setFeet} accessibilityLabel="Use feet and inches" />
      </View>
      <TextField
        label={feet ? 'Measured length (feet and inches)' : 'Measured length (mm)'}
        keyboardType={feet ? 'default' : 'number-pad'}
        value={text}
        onChangeText={setText}
        placeholder={entry.measured_mm ? String(entry.measured_mm) : undefined}
      />
      {diff ? (
        <Text
          style={diff.outside ? { color: color.warningText } : undefined}
          accessibilityLiveRegion="polite"
        >
          Difference: {diff.diff > 0 ? '+' : ''}
          {diff.diff} mm{diff.outside ? ', outside the tolerance' : ''}
        </Text>
      ) : null}
      <View style={styles.photos}>
        {entry.photo_file_ids.map((id) => (
          <Text key={id} variant="caption">
            Photo sent
          </Text>
        ))}
        {entry.pending.map((uri) => (
          <View key={uri} style={styles.photo}>
            <Image source={{ uri }} style={styles.thumb} accessibilityIgnoresInvertColors />
            <Text variant="caption">
              {photoState[uri] === 'failed'
                ? 'Not sent'
                : photoState[uri] === 'uploading'
                  ? 'Uploading'
                  : 'Waiting'}
            </Text>
            {photoState[uri] === 'failed' ? (
              <Pressable
                accessibilityRole="button"
                style={styles.target}
                onPress={() =>
                  update({
                    ...draft,
                    [wall.wall_id]: { ...entry, pending: entry.pending.filter((p) => p !== uri) },
                  })
                }
              >
                <Text>Try the photo again</Text>
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>
      <Button label="Add a photo" variant="secondary" onPress={() => void addPhoto()} />
      <TextField
        label="Note"
        optional
        maxLength={300}
        value={entry.note}
        onChangeText={(note) => update({ ...draft, [wall.wall_id]: { ...entry, note } })}
      />
      <Button label="Next wall" variant="secondary" onPress={next} />
      {said ? <Banner tone="info" title={said} /> : null}
      <Button label="Back to the plan list" variant="tertiary" onPress={() => router.back()} />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  photo: { alignItems: 'center', gap: space[4] },
  thumb: { width: 64, height: 64, borderRadius: radius.tile },
  target: { minHeight: 44, justifyContent: 'center' },
});
