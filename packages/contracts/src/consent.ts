import { z } from './zod';
import { Me } from './auth';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * Notice kinds a consent row can point at. `ai_processing` (MB-8, D-MB8-04) is its own versioned notice so the
 * AI consent re-prompts on its own text change; it never appears in `GET /legal/notices/current`.
 */
export const NoticeKind = z.enum(['privacy', 'terms', 'ai_processing']);
export type NoticeKind = z.infer<typeof NoticeKind>;

/** GET /legal/notices/current (08 §2.2). */
export const LegalNotice = z
  .object({
    id: z.uuid(),
    kind: z.enum(['privacy', 'terms']),
    version: z.string(),
    language: z.enum(['en', 'hi']),
    body_url: z.string(),
    summary: z.record(z.string(), z.unknown()),
    purposes: z.array(z.string()),
    material_change: z.boolean(),
    is_placeholder: z.boolean(),
    effective_at: isoInstant,
  })
  .strict();
export type LegalNotice = z.infer<typeof LegalNotice>;

export const LegalNoticeList = z.object({ data: z.array(LegalNotice) }).strict();
export type LegalNoticeList = z.infer<typeof LegalNoticeList>;

export const LegalNoticesQuery = z
  .object({
    kind: z.enum(['privacy', 'terms']).optional(),
    language: z.enum(['en', 'hi']).optional(),
  })
  .strict();
export type LegalNoticesQuery = z.infer<typeof LegalNoticesQuery>;

const ConsentItem = z
  .object({ notice_id: z.uuid(), purposes: z.array(z.string().min(1).max(64)).min(1).max(10) })
  .strict();

/** POST /me/consents (08 §2.2): give, withdraw (REQ-CNS-006) or decline. */
export const ConsentRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('given'), consents: z.array(ConsentItem).min(1).max(2) }).strict(),
  z
    .object({ action: z.literal('withdrawn'), consents: z.array(ConsentItem).min(1).max(2) })
    .strict(),
  z.object({ action: z.literal('declined') }).strict(),
]);
export type ConsentRequest = z.infer<typeof ConsentRequest>;

export const Consent = z
  .object({
    id: z.uuid(),
    notice: z
      .object({
        id: z.uuid(),
        kind: NoticeKind,
        version: z.string(),
        effective_at: isoInstant,
      })
      .strict(),
    purposes: z.array(z.string()),
    action: z.enum(['given', 'withdrawn']),
    channel: z.enum(['app', 'website']),
    created_at: isoInstant,
  })
  .strict();
export type Consent = z.infer<typeof Consent>;

export const ConsentResult = z
  .object({
    consents: z.array(Consent),
    me: Me,
    next: z.enum(['name', 'home', 'delete_account']).nullable(),
  })
  .strict();
export type ConsentResult = z.infer<typeof ConsentResult>;

/** Purposes the person currently holds for one notice: given minus later withdrawn. */
export const HeldConsent = z
  .object({
    notice: z
      .object({
        id: z.uuid(),
        kind: NoticeKind,
        version: z.string(),
        effective_at: isoInstant,
      })
      .strict(),
    purposes: z.array(z.string()),
    essential_purposes: z.array(z.string()),
    given_at: isoInstant,
  })
  .strict();
export type HeldConsent = z.infer<typeof HeldConsent>;

export const ConsentHistoryQuery = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();
export type ConsentHistoryQuery = z.infer<typeof ConsentHistoryQuery>;

/**
 * GET /me/consents (08 §2.2): history newest first. Contract addition: `current` lists the
 * purposes still held per notice, so A-18 view mode can offer withdrawal without replaying history.
 */
export const ConsentHistory = z
  .object({
    data: z.array(Consent),
    next_cursor: z.string().nullable(),
    current: z.array(HeldConsent),
  })
  .strict();
export type ConsentHistory = z.infer<typeof ConsentHistory>;
