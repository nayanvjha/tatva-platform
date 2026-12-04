import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Scenario 2 W0.04 (AC-08): only a person approves. No Tatva AI code (anything under
 * `src/modules/ai`, `src/modules/workspace`, or the design orchestrator) imports the approvals
 * service or its module, so no Tatva AI path can write an approval. The redesign approval routes
 * were moved out of `modules/ai` into `modules/projects` for this.
 */
const SRC = join(__dirname, '..', 'src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : [];
  });

const AI_CODE = [
  ...files(join(SRC, 'modules', 'ai')),
  ...files(join(SRC, 'modules', 'workspace')),
  ...files(join(SRC, 'modules', 'design')).filter((f) => /orchestrat/.test(f)),
];
// W3.02: nor the samples service (a sample photo never reaches Tatva AI, D-RW-01); W4.04: nor the
// milestone service or a job's evidence photos; W4.01: nor the snag list; W4.02: nor the handover,
// its line checks or the handover pack; W4.03: nor the job closure (Tatva AI never closes a job).
const REACHES =
  /approvals\.(service|module)|ApprovalsService|ApprovalsModule|RedesignApproval|plan-samples\.service|PlanSamplesService|spec_sample|project-milestones\.service|ProjectMilestonesService|project_evidence|project-issues\.service|ProjectIssuesService|project_issues|project-handover\.service|ProjectHandoverService|project_handover_lines|project_exports|project_export|loadHandoverRecord|project-close\.service|ProjectCloseService|handoverSnapshot|HANDOVER_ACCEPT_WORDING_VERSION/;

describe('Tatva AI never approves (AC-08)', () => {
  it('scans the Tatva AI modules and the design orchestrator', () => {
    expect(AI_CODE.length).toBeGreaterThan(20);
    expect(AI_CODE.some((f) => /orchestrat/.test(f))).toBe(true);
  });

  it('no Tatva AI file imports the approvals service or module', () => {
    const hits = AI_CODE.filter((f) => REACHES.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('the approvals record is written only from the person-led flows', () => {
    const writers = files(SRC)
      .filter((f) => /approvals\.record\(|this\.approvals\.record/.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(SRC.length + 1))
      .sort();
    expect(writers).toEqual([
      'modules/plan-estimates/plan-quotes.service.ts',
      // W4.04: the homeowner's milestone confirm.
      // W4.03: the homeowner's acceptance of handover, which closes the job.
      'modules/project-record/project-close.service.ts',
      'modules/project-record/project-milestones.service.ts',
      'modules/project-record/project-record.service.ts',
      'modules/projects/redesign-approval.service.ts',
      'modules/site-visits/site-visits.service.ts',
    ]);
  });
});
