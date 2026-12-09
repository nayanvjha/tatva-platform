import type { SpineProject } from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { useState } from 'react';
import { SPINE_COPY, spineApi } from '@/lib/project-spine';
import { ListRow } from '../Display';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';

/**
 * G-10 task 10 on the phone: save a design into a project the member can edit (owner or editor).
 * One key per sheet opening, so a retry never saves twice; the same design saved again says it is
 * already there. Boards keep their own Save.
 */
export function useSaveToProject(itemId: string) {
  const [visible, setVisible] = useState(false);
  const [projects, setProjects] = useState<SpineProject[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [key, setKey] = useState(uuidV4());

  const open = () => {
    setKey(uuidV4());
    setVisible(true);
    setProjects(null);
    spineApi.projects().then(
      (r) =>
        setProjects(
          r.data.filter((p) => !p.invite_id && (p.role === 'owner' || p.role === 'editor')),
        ),
      () => setProjects([]),
    );
  };
  const save = (p: SpineProject) =>
    spineApi.saveToProject(itemId, p.id, key).then(
      (r) => {
        setVisible(false);
        setNote(r.already_present ? SPINE_COPY.alreadyIn(p.name) : SPINE_COPY.savedTo(p.name));
      },
      () => setNote('That did not work. Try again.'),
    );

  const sheet = (
    <BottomSheet visible={visible} onClose={() => setVisible(false)} title={SPINE_COPY.pickProject}>
      {projects === null ? <Text tone="secondary">Loading your projects</Text> : null}
      {projects?.length === 0 ? <Text tone="secondary">{SPINE_COPY.noProjectToSave}</Text> : null}
      {(projects ?? []).map((p) => (
        <ListRow
          key={p.id}
          icon="project"
          title={p.name}
          onPress={() => void save(p)}
          testID={`pick-${p.id}`}
        />
      ))}
    </BottomSheet>
  );
  return { open, sheet, note };
}

/** One project the member can edit, and the board's asset in it when it is already there. */
export interface BoardProjectRow {
  project: SpineProject;
  assetId: string | null;
}

/** Finds the board's asset in each project (the same rows the project pages and the library read). */
export async function boardProjectRows(
  boardId: string,
  read: Pick<typeof spineApi, 'projects' | 'assets'> = spineApi,
): Promise<BoardProjectRow[]> {
  const r = await read.projects();
  const editable = r.data.filter(
    (p) => !p.invite_id && (p.role === 'owner' || p.role === 'editor'),
  );
  return Promise.all(
    editable.map(async (project) => {
      const list = await read.assets(project.id, 'kind=board&limit=60');
      const hit = list.data.find((a) => a.ref_id === boardId);
      return { project, assetId: hit?.id ?? null };
    }),
  );
}

/**
 * MVP-T15: a board in a home project, from the board's own screen. The sheet lists the projects
 * the member can edit, each saying whether the board is in it; a tap adds it (one key per tap, so
 * a retry never adds twice) or takes it out (the board itself is kept). The project pages on the
 * phone and the web, and the library, read the same project asset rows.
 */
export function useBoardToProject(boardId: string) {
  const [visible, setVisible] = useState(false);
  const [rows, setRows] = useState<BoardProjectRow[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const failed = 'That did not work. Try again.';

  const load = () =>
    boardProjectRows(boardId).then(setRows, () => {
      setRows([]);
      setNote(failed);
    });
  const open = () => {
    setVisible(true);
    setRows(null);
    setNote(null);
    void load();
  };
  const toggle = async (row: BoardProjectRow) => {
    if (busy) return;
    setBusy(true);
    try {
      if (row.assetId) {
        await spineApi.removeAsset(row.project.id, row.assetId);
        setNote(SPINE_COPY.boardRemoved(row.project.name));
      } else {
        await spineApi.attachBoard(row.project.id, boardId, uuidV4());
        setNote(SPINE_COPY.boardAdded(row.project.name));
      }
      await load();
    } catch {
      setNote(failed);
    } finally {
      setBusy(false);
    }
  };

  const sheet = (
    <BottomSheet visible={visible} onClose={() => setVisible(false)} title={SPINE_COPY.boardPick}>
      {rows === null ? <Text tone="secondary">Loading your projects</Text> : null}
      {rows?.length === 0 && !note ? (
        <Text tone="secondary">{SPINE_COPY.boardNoProject}</Text>
      ) : null}
      {note ? (
        <Text tone="secondary" accessibilityLiveRegion="polite">
          {note}
        </Text>
      ) : null}
      {(rows ?? []).map((r) => (
        <ListRow
          key={r.project.id}
          icon="project"
          title={r.project.name}
          supporting={r.assetId ? SPINE_COPY.boardIn : SPINE_COPY.boardAdd}
          onPress={() => void toggle(r)}
          testID={`board-project-${r.project.id}`}
        />
      ))}
    </BottomSheet>
  );
  return { open, sheet, note };
}
