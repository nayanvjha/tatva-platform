/*
 * T2-7 (09-TATVA-2/T2-7-SPATIAL-PLAN.md): the phone parts of "Plan this room in 3D".
 * - `SceneCheckPanel`: after a room is made, the design's furniture in it (each "estimated size")
 *   and up to three clearance lines, each marked "estimate" while the sizes are approximate
 *   (`GET /workspace/projects/:id/scenes/:designId/check`).
 * - `FromThisDesignLinks`: the 3D rooms and moodboards made from the same design
 *   (`GET /workspace/from-design`), on the board screen, the room designer and the sheet. It draws
 *   nothing until there is another item to open, and nothing when the server has no such route.
 * Both only read; nothing here writes or calls an AI model.
 */

import type { ApproximateSceneCheck, FromThisDesign } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { workspaceApi, type WsResult } from '@/lib/workspace';
import { space } from '@/theme';
import { clearanceText, pieceText } from './plan3d-model';
import { t } from './workspace-copy';
import { WsButton, WsText } from './ws-kit';

type Load<T> = () => Promise<WsResult<T>>;

type Once<T> = { kind: 'loading' } | { kind: 'none' } | { kind: 'ready'; data: T };

function useOnce<T>(load: Load<T> | undefined): Once<T> {
  const [state, setState] = useState<Once<T>>(load ? { kind: 'loading' } : { kind: 'none' });
  useEffect(() => {
    if (!load) return;
    let alive = true;
    void load().then((r) => {
      if (alive) setState(r.ok ? { kind: 'ready', data: r.data } : { kind: 'none' });
    });
    return () => {
      alive = false;
    };
    // The loader is fixed for the life of the panel (one room, one board).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}

/** The design's pieces and the clearance lines of one room made a moment ago. */
export function SceneCheckPanel({ load }: { load: Load<ApproximateSceneCheck> }) {
  const state = useOnce(load);
  if (state.kind === 'loading') {
    return (
      <WsText variant="small" tone="secondary" testID="plan3d-check-loading">
        {t('ws.plan3d.checks_loading')}
      </WsText>
    );
  }
  if (state.kind === 'none') return null;
  const { pieces, lines, labels } = state.data;
  return (
    <View style={st.block} testID="plan3d-check">
      {pieces.length ? (
        <>
          <WsText variant="label" header>
            {t('ws.plan3d.pieces')}
          </WsText>
          {pieces.map((p) => (
            <WsText key={p.ref} variant="small" testID={`plan3d-piece-${p.ref}`}>
              {pieceText(p)}
            </WsText>
          ))}
        </>
      ) : null}
      {lines.length ? (
        <>
          <WsText variant="label" header>
            {t('ws.plan3d.checks')}
          </WsText>
          {lines.map((l, i) => (
            <WsText key={`${l.kind}-${i}`} variant="small" testID={`plan3d-line-${i}`}>
              {clearanceText(l)}
            </WsText>
          ))}
        </>
      ) : null}
      {labels.estimate && (lines.length || pieces.length) ? (
        <WsText variant="caption" tone="secondary" testID="plan3d-estimate-note">
          {t('ws.plan3d.estimate_note')}
        </WsText>
      ) : null}
    </View>
  );
}

/**
 * "From this design": the other rooms and moodboards made from the same design. `self` is the
 * board or room on screen, left out of the list.
 */
export function FromThisDesignLinks({
  by,
  self,
  load,
  onLeave,
}: {
  by: { board_id: string } | { design_project_id: string };
  self: string;
  /** Tests pass their own; the app reads `GET /workspace/from-design`. */
  load?: Load<FromThisDesign>;
  /** Inside a sheet: close it first, so the next screen never opens under a modal. */
  onLeave?: () => void;
}) {
  const state = useOnce(load ?? (() => workspaceApi.fromDesign(by)));
  if (state.kind !== 'ready') return null;
  const rooms = state.data.rooms.filter((r) => r.id !== self);
  const boards = state.data.moodboards.filter((b) => b.id !== self);
  if (!rooms.length && !boards.length) return null;
  return (
    <View style={st.block} testID="from-this-design">
      <WsText variant="label" header>
        {t('ws.plan3d.from_design')}
      </WsText>
      <View style={st.row}>
        {rooms.map((r) => (
          <WsButton
            key={r.id}
            testID={`from-design-room-${r.id}`}
            label={t('ws.plan3d.room', { title: r.title })}
            variant="secondary"
            small
            onPress={() => {
              onLeave?.();
              router.push(`/design/${r.id}`);
            }}
          />
        ))}
        {boards.map((b) => (
          <WsButton
            key={b.id}
            testID={`from-design-board-${b.id}`}
            label={t('ws.plan3d.moodboard', { name: b.name })}
            variant="secondary"
            small
            onPress={() => {
              onLeave?.();
              router.push({ pathname: '/boards/[id]', params: { id: b.id } });
            }}
          />
        ))}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  block: { gap: space[8] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
