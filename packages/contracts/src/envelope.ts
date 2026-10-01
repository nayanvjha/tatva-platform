import { z } from './zod';
import { ERROR_CODES } from './errors';

/** Every non-2xx response (08 §1.8). */
export const ErrorBody = z
  .object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    details: z.record(z.string(), z.unknown()),
    request_id: z.string(),
  })
  .strict();

export const ErrorEnvelope = z.object({ error: ErrorBody }).strict();
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;

/** Validation failure detail: rule names only, never the submitted value (08 §1.9). */
export const ValidationFieldIssue = z.object({ path: z.string(), rule: z.string() }).strict();
export type ValidationFieldIssue = z.infer<typeof ValidationFieldIssue>;
