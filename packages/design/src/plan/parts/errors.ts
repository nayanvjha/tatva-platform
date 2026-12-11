import type { PartCheckFinding } from '@tatva/contracts';
import { PlanCommandError } from '../errors';

/**
 * AHS-P02.5: a part command refused for a part-spec rule. The API answers it as
 * `PART_SPEC_INVALID` (422) with `{ rule, param }`, never the submitted value.
 */
export class PartSpecError extends PlanCommandError {
  readonly rule: string;
  readonly param: string | null;
  readonly findings: readonly PartCheckFinding[];
  constructor(
    rule: string,
    message: string,
    param: string | null = null,
    findings: readonly PartCheckFinding[] = [],
  ) {
    super(message);
    this.name = 'PartSpecError';
    this.rule = rule;
    this.param = param;
    this.findings = findings;
  }
}

export const finding = (
  rule: string,
  message: string,
  severity: PartCheckFinding['severity'] = 'error',
  part_id: string | null = null,
): PartCheckFinding => ({ rule, severity, part_id, message: message.slice(0, 200) });
