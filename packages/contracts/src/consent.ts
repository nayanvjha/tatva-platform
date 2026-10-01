import { z } from './zod';
import { Me } from './auth';

const isoInstant = z.iso.datetime({ offset: false });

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

/** POST /me/consents. `withdrawn` arrives with the account screens (A-09) later in P3. */
export const ConsentRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('given'), consents: z.array(ConsentItem).min(1).max(2) }).strict(),
  z.object({ action: z.literal('declined') }).strict(),
]);
export type ConsentRequest = z.infer<typeof ConsentRequest>;

export const Consent = z
  .object({
    id: z.uuid(),
    notice: z
      .object({
        id: z.uuid(),
        kind: z.enum(['privacy', 'terms']),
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
