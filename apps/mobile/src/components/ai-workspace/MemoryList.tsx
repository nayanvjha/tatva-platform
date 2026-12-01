/*
 * AI3-06: "What Tatva remembers" on the phone, the same behaviour as the web list. The lines the
 * member asked Tatva AI to remember in this project ("remember this" in the chat), each with
 * Remove. Hidden while the switch is off (the list answers 404) or when there is nothing yet.
 * Colours come from the workspace theme tokens only.
 */

import type { ChatFigure, ProjectMemoryItem } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { workspaceApi, type WsResult } from '@/lib/workspace';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t } from './workspace-copy';
import { WsButton, WsText } from './ws-kit';

export interface MemoryState {
  items: ProjectMemoryItem[];
  /** False while the switch is off or the list could not be read: nothing is shown. */
  on: boolean;
  removing: string | null;
  failed: boolean;
  remove: (memoryId: string) => Promise<void>;
}

export interface MemoryApi {
  list: (projectId: string) => Promise<WsResult<{ items: ProjectMemoryItem[] }>>;
  remove: (projectId: string, memoryId: string) => Promise<WsResult<undefined>>;
}

const defaultApi: MemoryApi = {
  list: (id) => workspaceApi.memory(id),
  remove: (id, memoryId) => workspaceApi.removeMemory(id, memoryId),
};

/**
 * Reads the list for the project, again whenever `refreshKey` changes (the newest turn id, so a
 * "remember this" message shows its line once the reply arrives).
 */
export function useProjectMemory(
  projectId: string,
  refreshKey: string | number,
  api: MemoryApi = defaultApi,
): MemoryState {
  const [items, setItems] = useState<ProjectMemoryItem[]>([]);
  const [on, setOn] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  // A 404 means the switch is off: no more reads for this project.
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (gone) return;
    let live = true;
    void api.list(projectId).then((r) => {
      if (!live) return;
      setOn(r.ok);
      setItems(r.ok ? r.data.items : []);
      if (!r.ok && r.status === 404) setGone(true);
    });
    return () => {
      live = false;
    };
  }, [api, gone, projectId, refreshKey]);

  const remove = useCallback(
    async (memoryId: string) => {
      setRemoving(memoryId);
      setFailed(false);
      const r = await api.remove(projectId, memoryId);
      setRemoving(null);
      if (r.ok || r.status === 404) setItems((now) => now.filter((i) => i.id !== memoryId));
      else setFailed(true);
    },
    [api, projectId],
  );

  return { items, on, removing, failed, remove };
}

export function MemoryList({ memory }: { memory: MemoryState }) {
  if (!memory.on || memory.items.length === 0) return null;
  return (
    <View style={s.box} testID="ws-memory">
      <WsText variant="label" header>
        {t('ws.memory.title')}
      </WsText>
      <WsText variant="caption" tone="secondary">
        {t('ws.memory.note')}
      </WsText>
      {memory.items.map((item) => (
        <View key={item.id} style={s.row} testID="ws-memory-item">
          <View style={s.text}>
            <WsText variant="small">{item.text}</WsText>
          </View>
          <WsButton
            testID="ws-memory-remove"
            label={t('ws.memory.remove')}
            accessibilityLabel={t('ws.memory.remove_label', { text: item.text })}
            variant="tertiary"
            small
            busy={memory.removing === item.id}
            disabled={memory.removing !== null}
            onPress={() => void memory.remove(item.id)}
          />
        </View>
      ))}
      {memory.failed ? (
        <WsText variant="small" tone="danger" live testID="ws-memory-failed">
          {t('ws.memory.remove_failed')}
        </WsText>
      ) : null}
    </View>
  );
}

/** "600 mm", "12.5 m²": the engine's value and unit as the reply writes it. */
export function figureValue(f: Pick<ChatFigure, 'value' | 'unit'>): string {
  const v = Number.isInteger(f.value) ? f.value : Math.round(f.value * 100) / 100;
  const unit = { mm: ' mm', m: ' m', m2: ' m²', nos: '', pct: '%' }[f.unit];
  return `${v.toLocaleString('en-IN')}${unit}`;
}

/** AI3-06: the reply's engine figures, each with its "Estimate" or "Measured" tag. */
export function FigureList({ figures }: { figures: readonly ChatFigure[] }) {
  if (!figures.length) return null;
  return (
    <View style={s.figures} testID="ws-chat-figures">
      <WsText variant="label">{t('ws.chat.figures')}</WsText>
      {figures.map((f) => (
        <View key={f.ref} style={s.row} testID="ws-chat-figure">
          <View style={s.text}>
            <WsText variant="small">
              {t('ws.chat.figure_line', { label: f.label, value: figureValue(f) })}
            </WsText>
          </View>
          <View style={s.tag} testID={`ws-chat-figure-${f.basis}`}>
            <WsText variant="caption" tone="secondary">
              {f.basis === 'measured' ? t('ws.chat.figure_measured') : t('ws.chat.figure_estimate')}
            </WsText>
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: c.bgSubtle,
  },
  figures: { gap: space[4] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
  text: { flex: 1 },
  tag: {
    paddingHorizontal: space[8],
    paddingVertical: space[2],
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
});
