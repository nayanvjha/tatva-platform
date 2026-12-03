import {
  Approval,
  SpecificationList,
  SpecSample,
  type SpecificationLine,
  type SpecSampleState,
} from '@tatva/contracts';
import { SAMPLE_APPROVAL_WORDING_VERSION } from '@tatva/core';
import { api } from './api';
import { API_BASE_URL } from './config';

/**
 * Scenario 2 W3.02: physical samples of a plan's specification lines on the phone. The professional
 * records the sample photo at site; the homeowner approves or rejects it. The decision goes through
 * the shared approvals route. Photos are private: the phone loads them through the API's signed
 * path (iOS did not show a direct storage link, LIVE-03).
 */
const plan = (id: string) => `/plans/${encodeURIComponent(id)}/specification`;

export const samplesApi = {
  list: (planId: string) => api.request(plan(planId), { schema: SpecificationList }),
  request: (planId: string, lineId: string) =>
    api.request(`${plan(planId)}/lines/${encodeURIComponent(lineId)}/samples`, {
      method: 'POST',
      body: {},
      schema: SpecSample,
    }),
  record: (
    planId: string,
    lineId: string,
    sampleId: string,
    body: { file_id: string; note?: string; batch_ref?: string },
  ) =>
    api.request(
      `${plan(planId)}/lines/${encodeURIComponent(lineId)}/samples/${encodeURIComponent(sampleId)}/record`,
      { method: 'PUT', body, schema: SpecSample },
    ),
  decide: (projectId: string, sampleId: string, approve: boolean, reason?: string) =>
    api.request(`/home-projects/${encodeURIComponent(projectId)}/approvals`, {
      method: 'POST',
      body: {
        subject_kind: 'sample',
        subject_id: sampleId,
        version: 1,
        scope: 'material',
        decision: approve ? 'approved' : 'rejected',
        wording_version: SAMPLE_APPROVAL_WORDING_VERSION,
        ...(approve ? {} : { reason }),
      },
      schema: Approval,
    }),
};

export const SAMPLE_COPY = {
  title: 'Specification and samples',
  open: 'Specification and samples',
  empty: 'No specification lines yet.',
  screenNote: 'Screen colour is not approval.',
  state: {
    none: 'Sample needed',
    requested: 'Sample requested, waiting for its photo',
    recorded: 'Sample recorded, waiting for the homeowner',
    approved: 'Sample approved, line locked',
    rejected: 'Sample rejected',
  } satisfies Record<SpecSampleState, string>,
  stale: 'The line changed after this sample was recorded. Record a new sample.',
  record: 'Record sample',
  takePhoto: 'Take the sample photo',
  note: 'Note (light, wall, shutter)',
  batch: 'Batch number',
  send: 'Send for approval',
  sending: 'Sending',
  uploadFailed: 'The photo did not upload. Try again; it is sent once.',
  retry: 'Try again',
  approve: 'Approve sample',
  reject: 'Reject sample',
  reason: 'Why is it not right?',
  confirmReject: 'Send rejection',
  failed: 'That did not work. Try again.',
  loading: 'Loading the specification',
  off: 'The specification is not open for this plan.',
} as const;

/** "Fixture Paints, FX 1001 Chalk, eggshell": the line as words (also the photo's alt text). */
export function lineWords(l: SpecificationLine): string {
  const p = l.product;
  const head = [p.maker, [p.code, p.name].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const sheen = l.sheen ?? p.sheen;
  return `${head}${p.sku ? `, SKU ${p.sku}` : ''}${sheen ? `, ${sheen}` : ''}`;
}

/** What the person may do on a line now. */
export function sampleAction(
  l: SpecificationLine,
  can: { write: boolean; decide: boolean },
): 'record' | 'decide' | null {
  const s = l.sample;
  if (l.state === 'locked') return null;
  if (can.decide && s && l.sample_state === 'recorded' && !s.stale) return 'decide';
  if (
    can.write &&
    (l.sample_state === 'none' ||
      l.sample_state === 'requested' ||
      l.sample_state === 'rejected' ||
      !!s?.stale)
  )
    return 'record';
  return null;
}

/** The photo's address on this API (signed path), or the storage link from an older server. */
export const photoUri = (s: SpecSample | null) =>
  s?.photo_path ? `${API_BASE_URL}${s.photo_path}` : (s?.photo_url ?? null);
