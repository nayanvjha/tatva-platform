import { z } from './zod';

/**
 * Scenario 2 W1.10: each requirement the person gave, with a status the plan's own checks decide:
 * Met, Open or Conflict, a plain reason and the evidence. Statuses are computed on read and never
 * stored, so nothing (Tatva AI included) can write one. Met always has evidence: a check on a named
 * plan version, or a person's confirmation on a named version (only for what the plan cannot show).
 */
export const RequirementStatus = z.enum(['met', 'open', 'conflict']);
export type RequirementStatus = z.infer<typeof RequirementStatus>;

export const REQUIREMENT_STATUS_LABELS: Readonly<Record<RequirementStatus, string>> = {
  met: 'Met',
  open: 'Open',
  conflict: 'Conflict',
};

export const RequirementEvidence = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('check'),
      check: z.string(),
      version: z.number().int().min(1),
      observed: z.union([z.number(), z.string(), z.boolean()]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('person_confirmed'),
      version: z.number().int().min(1),
      by: z.string().max(120),
      at: z.string(),
    })
    .strict(),
]);
export type RequirementEvidence = z.infer<typeof RequirementEvidence>;

export const RequirementRow = z
  .object({
    /** `bedrooms`, `parking_cars`, `extra:pooja`, `wish:<id>` ... */
    key: z.string().max(80),
    /** The requirement in words: "3 bedrooms", "A pooja room", "Sunny reading corner". */
    label: z.string().max(240),
    status: RequirementStatus,
    reason: z.string().max(240),
    evidence: RequirementEvidence.nullable(),
    /** The value was filled in by Tatva, not said by the person. */
    assumed: z.boolean(),
    /** Only a person can confirm this row (the plan cannot show it). */
    confirmable: z.boolean(),
    /** For a Conflict: the ways to make it fit, in plain words. */
    options: z.array(z.string().max(200)).max(8),
    /** Scenario 2 W2.02: a row added from a board brief, with the board items it came from. */
    source: z.literal('board').optional(),
    element_ids: z.array(z.uuid()).max(20).optional(),
    /** W2.02: the canvas a board row came from (for the link back to its items). */
    document_id: z.uuid().optional(),
  })
  .strict();
export type RequirementRow = z.infer<typeof RequirementRow>;

export const RequirementList = z
  .object({
    plan_id: z.uuid().nullable(),
    version: z.number().int().min(1).nullable(),
    rows: z.array(RequirementRow).max(40),
  })
  .strict();
export type RequirementList = z.infer<typeof RequirementList>;

/** Scenario 2 W2.02: a requirement added from an approved board brief (`home_projects.design.board_rows`). */
export const BoardRequirement = z
  .object({
    key: z.string().min(1).max(80),
    label: z.string().min(1).max(200),
    document_id: z.uuid(),
    element_ids: z.array(z.uuid()).min(1).max(20),
  })
  .strict();
export type BoardRequirement = z.infer<typeof BoardRequirement>;

/** A person's confirmation, stored in `home_projects.design.confirmations` (server-stamped). */
export const RequirementConfirmation = z
  .object({
    key: z.string().min(1).max(80),
    version: z.number().int().min(1),
    by_user_id: z.uuid(),
    by_name: z.string().max(120),
    at: z.string(),
  })
  .strict();
export type RequirementConfirmation = z.infer<typeof RequirementConfirmation>;

export const ConfirmRequirement = z
  .object({ key: z.string().min(1).max(80), version: z.number().int().min(1) })
  .strict();
export type ConfirmRequirement = z.infer<typeof ConfirmRequirement>;

/** A stable key for a wish: its words, so removing another wish never moves a confirmation. */
export function wishKey(wish: string): string {
  let h = 2166136261;
  for (const ch of wish.trim().toLowerCase()) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return `wish:${h.toString(36)}`;
}
