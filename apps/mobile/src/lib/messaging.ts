import {
  ConversationCreated,
  ConversationDetail,
  MessageList,
  type CreateConversation,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { api, ApiError, NetworkError } from './api';

/**
 * Messaging data for the phone (P9, phases 4.6 to 4.8). Text only; nothing here logs or
 * reports message text (MSG-018).
 */

export const messagingApi = {
  /** `POST /conversations` (08 line 1723). 201 new or reopened, 200 appended: both succeed. */
  create: (body: CreateConversation, idempotencyKey: string) =>
    api.request('/conversations', {
      method: 'POST',
      body,
      schema: ConversationCreated,
      idempotencyKey,
      screenId: 'M-03',
    }),
  detail: (id: string) =>
    api.request(`/conversations/${encodeURIComponent(id)}`, { schema: ConversationDetail }),
  messages: (id: string, query = '') =>
    api.request(`/conversations/${encodeURIComponent(id)}/messages${query}`, {
      schema: MessageList,
    }),
};

/** One idempotency key per draft, so a retry of the same enquiry never creates a second (08 §1.12). */
export const enquiryKeys = new IdempotencyKeys();

export type EnquiryProblem =
  | { kind: 'too_short'; min: number }
  | { kind: 'limit'; resetsAt: string; limit: number }
  | { kind: 'declined'; reenquiryAfter: string | null }
  | { kind: 'closed' }
  | { kind: 'not_accepting' }
  | { kind: 'not_found' }
  | { kind: 'role' }
  | { kind: 'suspended' }
  | { kind: 'rate_limited'; retryAfterS: number }
  | { kind: 'offline' }
  | { kind: 'failed' };

/** Every answer `POST /conversations` can give, as the M-03 state it shows (frames file M-03). */
export function enquiryProblem(err: unknown): EnquiryProblem {
  if (err instanceof NetworkError) return { kind: 'offline' };
  if (!(err instanceof ApiError)) return { kind: 'failed' };
  const d = err.details;
  switch (err.code) {
    case 'VALIDATION_FAILED':
      return typeof d.min === 'number' ? { kind: 'too_short', min: d.min } : { kind: 'failed' };
    case 'ENQUIRY_LIMIT':
      return {
        kind: 'limit',
        resetsAt: typeof d.resets_at === 'string' ? d.resets_at : '',
        limit: typeof d.limit === 'number' ? d.limit : 10,
      };
    case 'CONVERSATION_CLOSED':
      return d.reason === 'declined'
        ? {
            kind: 'declined',
            reenquiryAfter: typeof d.reenquiry_after === 'string' ? d.reenquiry_after : null,
          }
        : { kind: 'closed' };
    case 'PRO_NOT_ACCEPTING':
    case 'SELF_TARGET':
      return { kind: 'not_accepting' };
    case 'NOT_FOUND':
      return { kind: 'not_found' };
    case 'ROLE_REQUIRED':
      return { kind: 'role' };
    case 'ACCOUNT_SUSPENDED':
      return { kind: 'suspended' };
    case 'RATE_LIMITED':
      return { kind: 'rate_limited', retryAfterS: Number(d.retry_after_s ?? 60) };
    default:
      return { kind: 'failed' };
  }
}

// -----------------------------------------------------------------------------------------------
// Drafts (MVP-D-053, D-P9-26): one per professional (M-03) or conversation (M-02), on the device
// only, never sent anywhere. Kept as files in the app's documents, so they survive a restart.

const draftFile = (key: string) =>
  new File(Paths.document, `draft-${key.replace(/[^a-z0-9-]/gi, '_').slice(0, 80)}.txt`);

export const drafts = {
  async read(key: string): Promise<string | null> {
    try {
      const file = draftFile(key);
      if (!file.exists) return null;
      const text = await file.text();
      return text.trim() ? text : null;
    } catch {
      return null;
    }
  },
  write(key: string, text: string): void {
    try {
      const file = draftFile(key);
      if (!text.trim()) {
        if (file.exists) file.delete();
        return;
      }
      if (!file.exists) file.create();
      file.write(text);
    } catch {
      // No draft is only an inconvenience.
    }
  },
  clear(key: string): void {
    try {
      const file = draftFile(key);
      if (file.exists) file.delete();
    } catch {
      // Nothing to clear.
    }
  },
};

// -----------------------------------------------------------------------------------------------
// The phone number notice (MSG-015, D-P9-02): shown once per conversation (or per professional
// before a conversation exists) on this device.

const noticeKey = (scope: string) =>
  `tatva.phonenotice.${scope.replace(/[^a-z0-9-]/gi, '_').slice(0, 60)}`;

export const phoneNotice = {
  async seen(scope: string): Promise<boolean> {
    try {
      return (await SecureStore.getItemAsync(noticeKey(scope))) === '1';
    } catch {
      return false;
    }
  },
  async markSeen(scope: string): Promise<void> {
    try {
      await SecureStore.setItemAsync(noticeKey(scope), '1');
    } catch {
      // Showing the notice again is the safe failure.
    }
  },
};
