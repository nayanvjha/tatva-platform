/*
 * AI3-14 (TATVA-DOCS/42-TATVA-AI-2.0/04 section 4.1): the Studio layout on the phone behind
 * `features.studio_ux`, over the same workspace data. Pure words and rules; the same words as the
 * web's `apps/web/.../studio-ux.ts`. The project steps say only what the project data shows; Spec
 * and Checks are never marked done here. Every start and tab shows only while its own switch is on.
 */

import type { WorkspaceProject } from '@tatva/contracts';
import { featureOn, type Features } from '@/lib/features';
import { madeConcepts } from './workspace-model';

export const UX_COPY = {
  tabDesign: 'Design',
  tabAssistant: 'Tatva AI',
  tabChecks: 'Checks',
  stepsTitle: 'Project steps',
  stepRoom: 'Your room',
  stepRoomDone: 'Photo added',
  stepRoomTodo: 'Add a photo of the room',
  stepDesigns: 'Designs',
  stepDesignsDone: '{n} made',
  stepDesignsOne: '1 made',
  stepDesignsTodo: 'None yet',
  stepSaved: 'Saved designs',
  stepSavedDone: '{n} saved',
  stepSavedOne: '1 saved',
  stepSavedTodo: 'Save the design you like',
  stepSpec: 'Specification',
  stepSpecHint: 'Sizes, materials and what is still open',
  stepChecks: 'Tatva checks',
  stepChecksHint: 'Indicators only, never an approval',
  stateDone: 'Done',
  stateNow: 'Next',
  stateTodo: 'Later',
  stepHint: 'Shows this part of the project',
  // Studio home starts that exist on the phone.
  moreStarts: 'More ways to start',
  startSizes: "From your room's sizes",
  startSizesBody: 'Type the sizes and place furniture in the room designer.',
  startBoards: 'Your moodboards',
  startBoardsBody: 'Boards you made from designs and ideas.',
} as const;

export const ux = (s: string, vars: Record<string, string | number> = {}) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));

/** The Studio layout is on (or on but not set up). Off: today's layout. */
export const studioUxOn = (features: Features): boolean => featureOn(features, 'studio_ux');

export type SpineStepId = 'room' | 'designs' | 'saved' | 'spec' | 'checks';
export type SpineState = 'done' | 'now' | 'todo';

export interface SpineStep {
  id: SpineStepId;
  label: string;
  detail: string;
  state: SpineState;
}

export interface SpineFacts {
  hasPhoto: boolean;
  designs: number;
  saved: number;
  spec: boolean;
  checks: boolean;
}

export function spineFacts(
  p: WorkspaceProject,
  tabs: { spec: boolean; checks: boolean },
): SpineFacts {
  return {
    hasPhoto: p.source_file_id !== null,
    designs: p.runs.reduce((n, r) => n + madeConcepts(r).length, 0),
    saved: p.versions.filter((v) => v.kind !== 'original').length,
    spec: tabs.spec,
    checks: tabs.checks,
  };
}

const count = (n: number, none: string, one: string, many: string) =>
  n === 0 ? none : n === 1 ? one : ux(many, { n });

/** The steps in order; the first step that is not done is "now". */
export function spineSteps(f: SpineFacts): SpineStep[] {
  const list: { step: Omit<SpineStep, 'state'>; done: boolean }[] = [
    {
      step: {
        id: 'room',
        label: UX_COPY.stepRoom,
        detail: f.hasPhoto ? UX_COPY.stepRoomDone : UX_COPY.stepRoomTodo,
      },
      done: f.hasPhoto,
    },
    {
      step: {
        id: 'designs',
        label: UX_COPY.stepDesigns,
        detail: count(
          f.designs,
          UX_COPY.stepDesignsTodo,
          UX_COPY.stepDesignsOne,
          UX_COPY.stepDesignsDone,
        ),
      },
      done: f.designs > 0,
    },
    {
      step: {
        id: 'saved',
        label: UX_COPY.stepSaved,
        detail: count(f.saved, UX_COPY.stepSavedTodo, UX_COPY.stepSavedOne, UX_COPY.stepSavedDone),
      },
      done: f.saved > 0,
    },
  ];
  if (f.spec)
    list.push({
      step: { id: 'spec', label: UX_COPY.stepSpec, detail: UX_COPY.stepSpecHint },
      done: false,
    });
  if (f.checks)
    list.push({
      step: { id: 'checks', label: UX_COPY.stepChecks, detail: UX_COPY.stepChecksHint },
      done: false,
    });
  let nowGiven = false;
  return list.map(({ step, done }) => {
    if (done) return { ...step, state: 'done' as const };
    if (!nowGiven) {
      nowGiven = true;
      return { ...step, state: 'now' as const };
    }
    return { ...step, state: 'todo' as const };
  });
}

export const STATE_WORDS: Record<SpineState, string> = {
  done: UX_COPY.stateDone,
  now: UX_COPY.stateNow,
  todo: UX_COPY.stateTodo,
};
