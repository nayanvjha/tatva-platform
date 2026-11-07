import {
  AiRun,
  Message,
  ProDocument,
  ProDocumentList,
  ProToolsStatus,
  type CreateProDocument,
  type PatchProDocument,
  type ProTool,
  type StartProDraft,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { z } from 'zod';
import { api } from './api';

/**
 * Professional tools (TB-11, D-TB-103): the client brief, quotation and client update inside one
 * conversation. Drafts are AI runs, followed with `useAiRun`; documents are the professional's own and
 * are sent as a `document` card only with the review tick. No analytics events (D-AID-17).
 */

const enc = encodeURIComponent;
const NoContent = z.undefined();
const keys = new IdempotencyKeys();

/** The screen id per tool (prompt 67: AI-07, AI-08, AI-09). */
export const PRO_TOOL_SCREEN: Record<ProTool, string> = {
  client_brief: 'AI-07',
  quotation: 'AI-08',
  client_update: 'AI-09',
};

export const proToolsApi = {
  status: (conversationId: string) =>
    api.request(`/conversations/${enc(conversationId)}/pro-tools`, {
      schema: ProToolsStatus,
      screenId: 'M-02',
    }),
  draft: async (conversationId: string, tool: ProTool, body: StartProDraft) => {
    const action = `pro-draft:${conversationId}:${tool}:${JSON.stringify(body)}`;
    const run = await api.request(
      `/conversations/${enc(conversationId)}/pro-tools/${tool}/drafts`,
      {
        method: 'POST',
        body,
        schema: AiRun,
        idempotencyKey: keys.keyFor(action),
        screenId: PRO_TOOL_SCREEN[tool],
      },
    );
    keys.release(action);
    return run;
  },
  create: async (conversationId: string, body: CreateProDocument) => {
    const action = `pro-doc:${conversationId}:${body.tool}:${body.run_id ?? 'blank'}`;
    const doc = await api.request(`/conversations/${enc(conversationId)}/pro-documents`, {
      method: 'POST',
      body,
      schema: ProDocument,
      idempotencyKey: keys.keyFor(action),
      screenId: PRO_TOOL_SCREEN[body.tool],
    });
    keys.release(action);
    return doc;
  },
  list: (conversationId: string) =>
    api.request(`/conversations/${enc(conversationId)}/pro-documents`, { schema: ProDocumentList }),
  get: (id: string) => api.request(`/pro-documents/${enc(id)}`, { schema: ProDocument }),
  patch: (id: string, body: PatchProDocument) =>
    api.request(`/pro-documents/${enc(id)}`, {
      method: 'PATCH',
      body,
      schema: ProDocument,
    }),
  remove: (id: string) =>
    api.request(`/pro-documents/${enc(id)}`, { method: 'DELETE', schema: NoContent }),
  send: async (id: string) => {
    const action = `pro-send:${id}`;
    const message = await api.request(`/pro-documents/${enc(id)}/send`, {
      method: 'POST',
      body: { reviewed: true },
      schema: Message,
      idempotencyKey: keys.keyFor(action),
    });
    keys.release(action);
    return message;
  },
};

/** "₹1,24,500" from paise, Indian grouping, whole rupees when there are no paise. */
export function rupees(paise: number): string {
  const r = paise / 100;
  const whole = Number.isInteger(r);
  return `₹${r.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Paise from what the professional typed ("9,500" or "9500.50"); null when it is not a figure. */
export function paiseFrom(text: string): number | null {
  const clean = text.replace(/[,₹\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

/** A quantity from what the professional typed, up to two decimals; null when it is not one. */
export function qtyFrom(text: string): number | null {
  const clean = text.replace(/[,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Number(clean);
}
