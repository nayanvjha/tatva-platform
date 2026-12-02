import type { PlanScene } from '@tatva/contracts';
import { surfaceAreas } from './surfaces';

/**
 * Scenario 2 W3.01: the subjects a specification line may name in a plan, from the W2.08 surface
 * model. `room_floor` and `ceiling` take the room id; `wall_face` takes `<roomId>:<face_ref>` (the
 * W2.08 `<wallId>:<piece>`, one entry per face even when a dado splits it); `element` takes the
 * furniture id. A line whose subject is not in this list is shown as orphaned, never deleted.
 */
export interface SpecSubject {
  kind: 'room_floor' | 'wall_face' | 'ceiling' | 'element';
  id: string;
  room_id: string | null;
  label: string;
}

export function specSubjects(scene: PlanScene): SpecSubject[] {
  const out: SpecSubject[] = [];
  const seen = new Set<string>();
  const push = (s: SpecSubject) => {
    const key = `${s.kind}|${s.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };
  for (const rs of surfaceAreas(scene)) {
    const room = rs.room;
    for (const s of rs.surfaces) {
      if (s.surface === 'floor')
        push({ kind: 'room_floor', id: room.id, room_id: room.id, label: `${room.name} floor` });
      else if (s.surface === 'ceiling')
        push({ kind: 'ceiling', id: room.id, room_id: room.id, label: `${room.name} ceiling` });
      else if (s.face_ref) {
        const n = out.filter((x) => x.kind === 'wall_face' && x.room_id === room.id).length + 1;
        push({
          kind: 'wall_face',
          id: `${room.id}:${s.face_ref}`,
          room_id: room.id,
          label: `${room.name} wall ${n}`,
        });
      }
    }
  }
  for (const f of scene.furniture)
    push({ kind: 'element', id: f.id, room_id: null, label: f.item.label });
  return out;
}
