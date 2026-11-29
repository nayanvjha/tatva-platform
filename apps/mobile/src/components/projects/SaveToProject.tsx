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
