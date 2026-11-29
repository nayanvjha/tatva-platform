import {
  AI_PICTURE_LEVEL,
  type RedesignExportKind,
  type RedesignVersion,
  type RedesignVersionList,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Tag } from '@/components/Display';
import { Banner, Skeleton, useOffline } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { ApiError } from '@/lib/api';
import { versionsApi } from '@/lib/redesign';
import { isVersionConflict, versionDisplayName } from '@/lib/version-history';
import { color, radius, space } from '@/theme';
import { BeforeAfter } from './BeforeAfter';
import { OutputLevelBadge } from './OutputLevelBadge';
import { PrivateImage } from './PrivateImage';
import { RedesignExportSheet } from './RedesignExportSheet';
import { RedesignShareSheet } from './RedesignShareSheet';
import { EXPORT, REDESIGN, SHARE, VERSIONS } from './redesign-copy';

/** ARD 10: a version renamed in the workspace shows its `label` here too (shared helper). */
const label = (v: RedesignVersion) =>
  `${versionDisplayName(v, VERSIONS.version)}, ${VERSIONS.kind[v.kind]}`;

/**
 * EC-011 versions (spec EC-R-10): the timeline of one design project. The selected version shows
 * with before and after (its own "before" photo), a strip of every version, "Make this the current
 * version" with undo and redo of those moves, two versions side by side, the person's note, and a
 * copy into a new project. Nothing is ever deleted or overwritten (D-EC-1101): restore only moves
 * the current pointer, and if another device moved it first the latest is shown instead (409).
 */
export function RedesignVersions({
  projectId,
  onDuplicated,
  keptWord,
}: {
  projectId: string;
  /**
   * ARD 06: "Kept" or "Not kept" for a version made for a workspace concept (the workspace history
   * reads it from the project's concepts), else null for no tag.
   */
  keptWord?: (v: RedesignVersion) => string | null;
  /** ARD 04B: where a copy opens (the workspace history opens it in the workspace). */
  onDuplicated?: (projectId: string) => void;
}) {
  const [list, setList] = useState<RedesignVersionList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [undo, setUndo] = useState<string[]>([]);
  const [redo, setRedo] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<{ tone: 'neutral' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<{ id: string; kind: RedesignExportKind } | null>(null);
  // EC-018 (EC-J-04, EC-J-07, EC-M-03): the version whose share sheet is open.
  const [sharingVersion, setSharingVersion] = useState<RedesignVersion | null>(null);
  const offline = useOffline();

  const show = useCallback((next: RedesignVersionList, select?: string | null) => {
    setList(next);
    const id = select ?? next.current_version_id ?? next.items[next.items.length - 1]?.id ?? null;
    setSelectedId(id);
    setNote(next.items.find((v) => v.id === id)?.note ?? '');
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await versionsApi.list(projectId);
      setLoadFailed(false);
      show(next);
    } catch {
      setLoadFailed(true);
    }
  }, [projectId, show]);

  useEffect(() => {
    let active = true;
    versionsApi.list(projectId).then(
      (next) => {
        if (active) show(next);
      },
      () => {
        if (active) setLoadFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [projectId, show]);

  if (loadFailed) {
    return (
      <TaskScreen title={VERSIONS.title}>
        <Banner tone="danger" title={VERSIONS.failed} />
        <Button
          label={VERSIONS.retry}
          variant="secondary"
          onPress={() => {
            setLoadFailed(false);
            void load();
          }}
        />
      </TaskScreen>
    );
  }
  if (!list) {
    return (
      <TaskScreen title={VERSIONS.title}>
        <Skeleton lines={3} />
      </TaskScreen>
    );
  }

  const selected = list.items.find((v) => v.id === selectedId) ?? null;
  const other = comparing ? (list.items.find((v) => v.id === compareId) ?? null) : null;

  /** Moves the current pointer, recording the move for undo (or redo). */
  async function moveTo(targetId: string, record: 'undo' | 'redo' | 'fresh') {
    if (!list) return;
    const from = list.current_version_id;
    setBusy(true);
    setNotice(null);
    try {
      const next = await versionsApi.restore(targetId, from);
      if (from) {
        if (record === 'redo') setUndo((u) => [...u, from]);
        else if (record === 'undo') setRedo((r) => [...r, from]);
        else {
          setUndo((u) => [...u, from]);
          setRedo([]);
        }
      }
      show(next, targetId);
    } catch (err) {
      if (err instanceof ApiError && isVersionConflict(err.code)) {
        setUndo([]);
        setRedo([]);
        setNotice({ tone: 'neutral', text: VERSIONS.conflict });
        await load();
      } else {
        setNotice({ tone: 'danger', text: VERSIONS.actionFailed });
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveNote() {
    if (!selected) return;
    setNotice(null);
    try {
      const v = await versionsApi.note(selected.id, note.trim());
      setList((l) => (l ? { ...l, items: l.items.map((x) => (x.id === v.id ? v : x)) } : l));
      setNotice({ tone: 'neutral', text: VERSIONS.noteSaved });
    } catch {
      setNotice({ tone: 'danger', text: VERSIONS.actionFailed });
    }
  }

  async function duplicate() {
    if (!selected) return;
    setBusy(true);
    setNotice(null);
    try {
      const copy = await versionsApi.duplicate(selected.id);
      if (onDuplicated) onDuplicated(copy.project_id);
      else router.push(`/ai/versions/${copy.project_id}`);
    } catch {
      setNotice({ tone: 'danger', text: VERSIONS.actionFailed });
    } finally {
      setBusy(false);
    }
  }

  function pick(v: RedesignVersion) {
    if (comparing && selected && v.id !== selected.id) {
      setCompareId(v.id);
      return;
    }
    setSelectedId(v.id);
    setNote(v.note ?? '');
  }

  const isCurrent = selected?.id === list.current_version_id;
  return (
    <TaskScreen title={VERSIONS.title} lede={REDESIGN.project(list.project_title)}>
      {notice ? <Banner tone={notice.tone} title={notice.text} /> : null}
      {list.items.length === 0 ? (
        <Text variant="body" tone="secondary">
          {VERSIONS.empty}
        </Text>
      ) : null}

      {selected && other ? (
        <View style={s.pair}>
          {[selected, other].map((v) => (
            <View key={v.id} style={s.half}>
              <PrivateImage fileId={v.file_id} style={s.halfImage} label={label(v)} />
              <Text variant="caption" tone="secondary">
                {label(v)}
              </Text>
            </View>
          ))}
        </View>
      ) : selected ? (
        selected.kind === 'original' ? (
          <PrivateImage fileId={selected.file_id} style={s.hero} label={label(selected)} />
        ) : (
          <BeforeAfter
            beforeId={selected.original_file_id}
            afterId={selected.file_id}
            afterLabel={label(selected)}
          />
        )
      ) : null}

      {selected ? (
        <View style={s.tags}>
          <Tag label={VERSIONS.version(selected.number)} />
          {isCurrent ? <Tag label={VERSIONS.current} /> : null}
          {keptWord?.(selected) ? <Tag label={keptWord(selected)!} /> : null}
          {selected.made_with_ai ? <Tag label={REDESIGN.madeWithAi} /> : null}
        </View>
      ) : null}
      {selected?.made_with_ai ? (
        <Text variant="caption" tone="secondary">
          {REDESIGN.notAPlan}
        </Text>
      ) : null}
      {selected?.made_with_ai ? (
        // W1.01 (AC-01): a Tatva AI version is level 1, from the shared rule.
        <OutputLevelBadge level={1} reason={AI_PICTURE_LEVEL.output_level_reason} />
      ) : null}

      <View style={s.strip}>
        {list.items.map((v) => {
          const on = v.id === selectedId || v.id === compareId;
          const parts = [label(v)];
          const kept = keptWord?.(v) ?? null;
          if (kept) parts.push(kept);
          if (v.is_current) parts.push(VERSIONS.current);
          if (on) parts.push(VERSIONS.selected);
          return (
            <Pressable
              key={v.id}
              onPress={() => pick(v)}
              accessibilityRole="button"
              accessibilityLabel={parts.join(', ')}
              style={[s.thumbWrap, on && s.thumbOn]}
            >
              <PrivateImage fileId={v.file_id} variant="thumb" style={s.thumb} label={label(v)} />
              <Text variant="caption" tone={v.is_current ? 'primary' : 'secondary'}>
                {VERSIONS.version(v.number)}
              </Text>
              {kept ? (
                <Text variant="caption" tone="secondary">
                  {kept}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {selected ? (
        <View style={s.actions}>
          <Button
            label={isCurrent ? VERSIONS.isCurrent : VERSIONS.makeCurrent}
            disabled={isCurrent || busy}
            onPress={() => void moveTo(selected.id, 'fresh')}
          />
          <View style={s.row}>
            <Button
              label={VERSIONS.undo}
              variant="secondary"
              size="sm"
              fullWidth={false}
              disabled={undo.length === 0 || busy}
              onPress={() => {
                const target = undo[undo.length - 1]!;
                setUndo((u) => u.slice(0, -1));
                void moveTo(target, 'undo');
              }}
            />
            <Button
              label={VERSIONS.redo}
              variant="secondary"
              size="sm"
              fullWidth={false}
              disabled={redo.length === 0 || busy}
              onPress={() => {
                const target = redo[redo.length - 1]!;
                setRedo((r) => r.slice(0, -1));
                void moveTo(target, 'redo');
              }}
            />
          </View>
          <Text variant="caption" tone="tertiary">
            {VERSIONS.keptNote}
          </Text>
          {list.items.length > 1 ? (
            <Button
              label={comparing ? VERSIONS.stopCompare : VERSIONS.compare}
              variant="tertiary"
              onPress={() => {
                setComparing(!comparing);
                setCompareId(null);
              }}
            />
          ) : null}
          {comparing && !other ? (
            <Text variant="caption" tone="secondary">
              {VERSIONS.compareHint}
            </Text>
          ) : null}
          <TextField
            label={VERSIONS.note}
            value={note}
            onChangeText={setNote}
            placeholder={VERSIONS.notePlaceholder}
            maxLength={500}
            multiline
            showCounter
          />
          <Button
            label={VERSIONS.saveNote}
            variant="secondary"
            disabled={note.trim() === (selected.note ?? '')}
            onPress={() => void saveNote()}
          />
          <Button
            label={VERSIONS.duplicate}
            variant="tertiary"
            disabled={busy}
            onPress={() => void duplicate()}
          />
          <View style={s.actions}>
            <Text variant="label">{SHARE.heading}</Text>
            <Button
              label={SHARE.open}
              variant="secondary"
              disabled={offline}
              reason={offline ? EXPORT.needsConnection : undefined}
              onPress={() => setSharingVersion(selected)}
            />
          </View>
          {selected.made_with_ai ? (
            <View style={s.actions}>
              <Text variant="label">{EXPORT.heading}</Text>
              <Button
                label={EXPORT.image}
                variant="secondary"
                disabled={offline}
                reason={offline ? EXPORT.needsConnection : undefined}
                onPress={() => setExporting({ id: selected.id, kind: 'image' })}
              />
              <Button
                label={EXPORT.pair}
                variant="secondary"
                disabled={offline}
                reason={offline ? EXPORT.needsConnection : undefined}
                onPress={() => setExporting({ id: selected.id, kind: 'before_after' })}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      <RedesignShareSheet
        projectId={list.project_id}
        projectTitle={list.project_title}
        version={sharingVersion}
        onClose={() => setSharingVersion(null)}
      />
      <RedesignExportSheet
        versionId={exporting?.id ?? null}
        kind={exporting?.kind ?? 'image'}
        onClose={() => setExporting(null)}
      />
    </TaskScreen>
  );
}

const s = StyleSheet.create({
  hero: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.ctl,
    backgroundColor: color.bgSunken,
  },
  pair: { flexDirection: 'row', gap: space[8] },
  half: { flex: 1, gap: space[4] },
  halfImage: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: radius.ctl,
    backgroundColor: color.bgSunken,
  },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  thumbWrap: {
    alignItems: 'center',
    gap: space[2],
    borderRadius: radius.ctl,
    borderWidth: 2,
    borderColor: 'transparent',
    padding: space[2],
  },
  thumbOn: { borderColor: color.actionPrimary },
  thumb: { width: space[64], height: space[48], borderRadius: radius.ctl },
  actions: { gap: space[8] },
  row: { flexDirection: 'row', gap: space[8] },
});
