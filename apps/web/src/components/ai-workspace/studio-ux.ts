/*
 * AI3-14 (TATVA-DOCS/42-TATVA-AI-2.0/04 section 4.1): the Studio layout behind `features.studio_ux`.
 * Pure words and rules only; the screens read them. The project steps say only what the project
 * data shows (a photo, made designs, saved versions); Spec and Checks are never marked done here,
 * because their state lives in their own tabs. Every entry and action shows only when its own
 * switch is not off. The phone holds the same words in `apps/mobile/.../studio-ux.ts`.
 */

import type { AppFeatures, FeatureFlagId, WorkspaceProject } from '@tatva/contracts';
import { featureState } from '@/components/ai-helpers/ai-model';
import { madeConcepts } from './workspace-model';

export const UX_COPY = {
  // The right panel's tabs and the left panel's name.
  project: 'Project',
  tabAssistant: 'Tatva AI',
  tabInspector: 'Inspector',
  tabChecks: 'Checks',
  inspectorEmpty: 'Choose a design or a version to see its details here.',
  designSettings: 'Design settings',
  versions: 'Versions',
  // The project steps.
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
  // Result actions that are new in the centre row.
  writeBrief: 'Write a brief from this room',
  furnitureSpec: 'Furniture spec',
  openChecks: 'Tatva checks',
  // Studio home entries.
  startTitle: 'Start a design',
  startPhoto: 'From a photo of your room',
  startPhotoBody: 'Upload a photo; Tatva AI suggests designs you can refine.',
  startPlan: 'From a floor plan',
  startPlanBody: 'Draw or import a plan in Plan Studio.',
} as const;

export const ux = (s: string, vars: Record<string, string | number> = {}) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));

/** The Studio layout is on (or on but not set up). Off: today's layout everywhere. */
export const studioUxOn = (features: AppFeatures | null): boolean =>
  featureState(features, 'studio_ux') !== 'off';

/** A switch that is not off (on, or on but not set up). */
export const switchOn = (features: AppFeatures | null, id: FeatureFlagId): boolean =>
  featureState(features, id) !== 'off';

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
  /** The Spec tab exists (its switch is on and the API answered). */
  spec: boolean;
  /** The Checks tab exists (its switch is not off). */
  checks: boolean;
}

/** The facts the steps read, from the project payload only. */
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

/**
 * The project steps in order. Room, designs and saved are done when the data shows it; the first
 * step that is not done is "now". Spec and Checks appear only when their tab exists and are never
 * marked done (the tab itself says what is open).
 */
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
        detail:
          f.designs === 0
            ? UX_COPY.stepDesignsTodo
            : f.designs === 1
              ? UX_COPY.stepDesignsOne
              : ux(UX_COPY.stepDesignsDone, { n: f.designs }),
      },
      done: f.designs > 0,
    },
    {
      step: {
        id: 'saved',
        label: UX_COPY.stepSaved,
        detail:
          f.saved === 0
            ? UX_COPY.stepSavedTodo
            : f.saved === 1
              ? UX_COPY.stepSavedOne
              : ux(UX_COPY.stepSavedDone, { n: f.saved }),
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

/**
 * "Write a brief from this room": the web brief form prefilled from the workspace room reading (a
 * `room_analysis` run), only while the brief switch is not off and the reading finished.
 */
export function briefReadingId(p: WorkspaceProject, features: AppFeatures | null): string | null {
  if (!switchOn(features, 'design_brief')) return null;
  const r = p.reading;
  // The brief route reads only a finished (`done`) room reading.
  return r && r.status === 'done' ? r.run_id : null;
}
