import { Injectable, type PipeTransform } from '@nestjs/common';
import type { ValidationFieldIssue } from '@tatva/contracts';
import type { ZodType } from 'zod';
import { ApiError } from '../errors/api-error';
import { normaliseInput } from './normalise';

/**
 * Validates a body, query or path value against a schema from @tatva/contracts
 * (08 §1.10 V-1). Failures answer 400 VALIDATION_FAILED with rule names only: the
 * submitted value is never echoed.
 *
 *   @Body(new ZodPipe(CreateThing)) body: CreateThing
 */
@Injectable()
export class ZodPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(normaliseInput(value));
    if (result.success) return result.data;
    const fields: ValidationFieldIssue[] = result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.') || '(root)',
      rule: issue.code === 'custom' ? (issue.message ?? 'custom') : issue.code,
    }));
    throw new ApiError('VALIDATION_FAILED', { fields });
  }
}
