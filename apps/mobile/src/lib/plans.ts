import {
  HomeProjectList,
  PlanDetail,
  PlanList,
  PlanRoomLinkList,
  SpatialIndex,
  type PlanFinding,
  type PlanScene,
} from '@tatva/contracts';
import { useCallback, useState } from 'react';
import { z } from 'zod';
import { track } from './analytics';
import { api } from './api';
import { featureOn, useFeatures, useFeaturesLoaded } from './features';
import {
  answerPlanQuestion,
  type PhoneAnswer,
  type PhoneQuestionContext,
} from './plan-conversation';
import { planUnits } from './plan-view-model';

/**
 * BF-151 / DS-041 (D-BF-1512, D-BF-1517, REVIEW): the phone app's home plan reads. Read-only by
 * construction: every call here is a GET (the test fails on any other method), and the app never
 * calls `PUT /plans/:id`, the assistant turn route or any other write. The plan is held in memory
 * for this session only, so the last opened plan can be shown offline; nothing is written to the
 * device (DS-041 item 13).
 */

const enc = encodeURIComponent;

/** `GET /plans/:id` accepts any detail the server sends; a scene this build cannot read is told
 * apart from a broken answer, so the screen can say "Update the app" (DS-041 section 3). */
const DetailLoose = z.object({ ...PlanDetail.shape, scene: z.unknown() }).passthrough();

export class PlanTooNewError extends Error {
  constructor() {
    super('plan scene is newer than this build');
  }
}

export const plansApi = {
  projects: () =>
    api.request('/home-projects?archived=false&limit=50', { schema: HomeProjectList }),
  list: () => api.request('/plans', { schema: PlanList }),
  get: async (id: string): Promise<PlanDetail> => {
    const raw = await api.request(`/plans/${enc(id)}`, { schema: DetailLoose });
    const parsed = PlanDetail.safeParse(raw);
    if (!parsed.success) throw new PlanTooNewError();
    return parsed.data;
  },
  roomLinks: (id: string) =>
    api.request(`/plans/${enc(id)}/room-links`, { schema: PlanRoomLinkList }),
  // SI-002: the server-computed Spatial Intelligence index (with the project's city). 404 when the
  // feature is off; the caller gates on `spatial_index` before fetching.
  spatialIndex: (id: string) =>
    api.request(`/plans/${enc(id)}/spatial-index`, { schema: SpatialIndex }),
};

/** The phone viewer's switch (`plan_app_viewer`, which requires `plan_generation`). Null until the
 * features answer; a failure keeps it off. */
export function usePlanViewerEnabled(): boolean | null {
  const features = useFeatures();
  const loaded = useFeaturesLoaded();
  return loaded ? featureOn(features, 'plan_app_viewer') : null;
}

// In memory only, for this session (DS-041 item 13): never written to device storage.
const memory = new Map<string, PlanDetail>();

export function rememberPlan(plan: PlanDetail): void {
  memory.set(plan.id, plan);
}

export function rememberedPlan(id: string): PlanDetail | null {
  return memory.get(id) ?? null;
}

/** Test hook. */
export function forgetPlans(): void {
  memory.clear();
}

export interface ConversationMessage {
  id: number;
  from: 'you' | 'tatva';
  text: string;
  answer?: PhoneAnswer;
}

/**
 * BF-151 section 9: the sheet's conversation, run by the rule-based reader in the app on the plan
 * in memory. Sends one analytics event per question with the answer kind only, never the words.
 */
export function usePlanConversation(
  planId: string,
  plan: PlanScene,
  findings: readonly PlanFinding[],
  selectedRoomId: string | null = null,
) {
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const ask = useCallback(
    (text: string) => {
      const ctx: PhoneQuestionContext = { plan, findings, units: planUnits(plan), selectedRoomId };
      const a = answerPlanQuestion(text, ctx);
      setMessages((m) => [
        ...m,
        { id: m.length + 1, from: 'you', text: text.trim() },
        { id: m.length + 2, from: 'tatva', text: a.text, answer: a },
      ]);
      track('plan_app_question_asked', { plan_id: planId, answer: a.kind });
      return a;
    },
    [planId, plan, findings, selectedRoomId],
  );
  return { messages, ask };
}
