import { featureOn, resetFeatures, useFeatures, useFeaturesLoaded } from './features';
import {
  AdaptCandidate,
  AdaptResult,
  BenchProposal,
  type BenchRequest,
  DesignExport,
  type DesignExportFormat,
  DesignLibrary,
  DesignProject,
  DesignProjectList,
  DesignSceneAny,
  DesignStatus,
  DesignVersionList,
  ShareDesignResult,
  SharedDesign,
  type AdaptResultV2,
  type CreateDesignProject,
  type DesignProjectV2,
  type DesignSceneV2,
  type DesignVisibility,
  type SharedDesignV2,
  PlanLinkForDesign,
  RoomChangesApplied,
  PlanRoomLink,
  DesignRevisionView,
  type RevisionReasonCode,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { upgradeScene } from '@tatva/design';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { api } from './api';
import { publicUrl } from './share';

/**
 * The app's design studio data layer (26-AI-DESIGN-PLATFORM doc 03 §5). Every route but
 * `GET /design/status` answers 404 while `features.design_studio` is off; the app asks status
 * first and never shows an entry while it is off. The scene is edited on the phone with the same
 * engine the server runs (`@tatva/design`); the server re-validates every save.
 */

const NoContent = z.undefined();

// TB-8 (D-TB-56): the client sends `x-tatva-scene-versions: 1,2`, so the server answers v2. The
// app still reads a v1 scene (a server before TB-8, or a stored row) and upgrades it on arrival, so
// every screen works on v2 only. Each shape is the contract's own with the scene widened.
const ProjectAny = z.object({ ...DesignProject.shape, scene: DesignSceneAny.nullable() }).strict();
const AdaptAny = z
  .object({
    ...AdaptResult.shape,
    candidates: z.array(z.object({ ...AdaptCandidate.shape, scene: DesignSceneAny }).strict()),
  })
  .strict();
const SharedAny = z.object({ ...SharedDesign.shape, scene: DesignSceneAny }).strict();

const toV2Project = (p: z.infer<typeof ProjectAny>): DesignProjectV2 => ({
  ...p,
  scene: p.scene ? upgradeScene(p.scene) : null,
});
const enc = encodeURIComponent;
const createKeys = new IdempotencyKeys();

export const designApi = {
  status: () => api.request('/design/status', { schema: DesignStatus }),
  library: () => api.request('/design/library', { schema: DesignLibrary }),
  list: () => api.request('/design/projects', { schema: DesignProjectList, screenId: 'DS-01' }),
  get: async (id: string) =>
    toV2Project(await api.request(`/design/projects/${enc(id)}`, { schema: ProjectAny })),
  create: async (body: CreateDesignProject) => {
    const action = `design-create:${body.title}:${body.source_idea_id ?? ''}`;
    const created = await api.request('/design/projects', {
      method: 'POST',
      body,
      schema: ProjectAny,
      idempotencyKey: createKeys.keyFor(action),
      screenId: 'DS-02',
    });
    createKeys.release(action);
    return toV2Project(created);
  },
  /** Saves a v2 scene (`SaveDesignSceneAny`). Overrides go with `by_user_id` and `at` null; the
   * server stamps them. 409 DESIGN_SCENE_NEWER and 422 DESIGN_OVERRIDE_NOT_ALLOWED come back as
   * ApiError (see `saveErrorText`). */
  save: async (id: string, baseVersion: number, scene: DesignSceneV2) =>
    toV2Project(
      await api.request(`/design/projects/${enc(id)}/scene`, {
        method: 'PUT',
        body: {
          base_version: baseVersion,
          scene: {
            ...scene,
            rule_overrides: scene.rule_overrides.map((o) => ({ ...o, by_user_id: null, at: null })),
          },
        },
        schema: ProjectAny,
      }),
    ),
  versions: (id: string) =>
    api.request(`/design/projects/${enc(id)}/versions`, { schema: DesignVersionList }),
  /** AI3-12: one tapped reason for a saved version 2 or later (professionals only; 201 or 200). */
  revisionReason: (id: string, version: number, reasonCode: RevisionReasonCode) =>
    api.request(`/design/projects/${enc(id)}/versions/${version}/revision-reason`, {
      method: 'POST',
      body: { reason_code: reasonCode },
      schema: DesignRevisionView,
    }),
  adapt: async (id: string, ideaId?: string | null): Promise<AdaptResultV2> => {
    const out = await api.request(`/design/projects/${enc(id)}/adapt`, {
      method: 'POST',
      body: ideaId ? { idea_id: ideaId } : {},
      schema: AdaptAny,
    });
    return {
      ...out,
      candidates: out.candidates.map((c) => ({ ...c, scene: upgradeScene(c.scene) })),
    };
  },
  /** TB-7 (D-TB-46): three bench options for one wall of the last saved plan; read only. */
  benchOptions: (id: string, body: BenchRequest) =>
    api.request(`/design/projects/${enc(id)}/bench-options`, {
      method: 'POST',
      body,
      schema: BenchProposal,
      screenId: 'DS-04',
    }),
  /** TB-10 (D-TB-92): the last saved scene as a DXF plan or a glTF binary model, base64 in JSON. */
  exportDesign: (id: string, format: DesignExportFormat) =>
    api.request(`/design/projects/${enc(id)}/export?format=${format}`, {
      schema: DesignExport,
      screenId: 'DS-04',
    }),
  share: (id: string, visibility: DesignVisibility) =>
    api.request(`/design/projects/${enc(id)}/share`, {
      method: 'PUT',
      body: { visibility },
      schema: ShareDesignResult,
    }),
  shared: async (token: string): Promise<SharedDesignV2> => {
    const out = await api.request(`/design/shared/${enc(token)}`, { schema: SharedAny });
    return { ...out, scene: upgradeScene(out.scene) };
  },
  remove: (id: string) =>
    api.request(`/design/projects/${enc(id)}`, { method: 'DELETE', schema: NoContent }),
  /** EC-012 stage 1 = DS-037: the home plan this room came from; 404 when it has none. */
  planLink: (id: string) =>
    api.request(`/design/projects/${enc(id)}/plan-link`, {
      schema: PlanLinkForDesign,
      screenId: 'DS-03',
    }),
  /** Marks the differences seen at these versions; changes neither the plan nor the room. */
  reviewPlanLink: (planId: string, linkId: string, planVersion: number, designVersion: number) =>
    api.request(`/plans/${enc(planId)}/room-links/${enc(linkId)}/reviewed`, {
      method: 'POST',
      body: { plan_version: planVersion, design_version: designVersion },
      schema: PlanRoomLink,
      screenId: 'DS-03',
    }),
  /**
   * EC-012 stage 2 (D-EC-1206): the room designer's own changes written to the home plan. With
   * `preview` nothing is written; the answer lists what would change and what stays.
   */
  applyRoomChanges: (
    planId: string,
    linkId: string,
    planVersion: number,
    designVersion: number,
    preview: boolean,
  ) =>
    api.request(`/plans/${enc(planId)}/room-links/${enc(linkId)}/apply-room-changes`, {
      method: 'POST',
      body: { plan_version: planVersion, design_version: designVersion, preview },
      schema: RoomChangesApplied,
      screenId: 'DS-03',
    }),
};

/** TB-10: `designApi.exportDesign` by its own name. */
export const exportDesign = (id: string, format: DesignExportFormat) =>
  designApi.exportDesign(id, format);

/** Whether the design studio is on. Off until the answer arrives; a failure keeps it off. */
export function useDesignEnabled(): boolean | null {
  // EC-003: read from the one route, `GET /app/features` (`design_canvas`); null until it answers.
  const features = useFeatures();
  const loaded = useFeaturesLoaded();
  return loaded ? featureOn(features, 'design_canvas') : null;
}

/** Test hook: forget the cached switch. */
export function resetDesignStatus(): void {
  resetFeatures();
}

/**
 * Loads once per `key` and again on `reload()`. State is set only in the promise callbacks.
 * `load` is read when `key` or the attempt changes, so it may be an inline arrow.
 */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    let live = true;
    loader.current().then(
      (d) => {
        if (!live) return;
        setError(null);
        setData(d);
      },
      (e: unknown) => {
        if (live) setError(e);
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  return { data, error, reload, setData };
}

/**
 * G-03 gap: link holders open the public web page (`/shared/design/{token}`, G-03), which works
 * with or without the app. With no public web origin in this build, the app address is used.
 */
export function shareLink(token: string): string {
  return (
    publicUrl(`/shared/design/${encodeURIComponent(token)}`) ?? `tatva://design/shared/${token}`
  );
}
