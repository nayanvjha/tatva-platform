import type { Milestone, Project, ProjectIssue } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { firstName, openDecisions } from './job-decisions';

const project = (o: Partial<Project> = {}) =>
  ({
    my_side: 'homeowner',
    frozen: false,
    current_estimate: { version: 2, status: 'sent', total_paise: 500_000 },
    ...o,
  }) as Project;
const ms = (status: Milestone['status']) => ({ id: `m-${status}`, status }) as Milestone;
const issue = (
  status: ProjectIssue['status'],
  fixed_by: ProjectIssue['fixed_by'] = 'professional',
) => ({ id: `i-${status}-${fixed_by}`, status, fixed_by }) as ProjectIssue;

describe('MVP-T16 openDecisions', () => {
  it('lists a sent estimate, submitted milestones and snags the professional fixed', () => {
    const d = openDecisions(
      project(),
      [ms('submitted'), ms('in_progress'), ms('confirmed')],
      [issue('fixed'), issue('open'), issue('fixed', 'homeowner'), issue('accepted')],
    );
    expect(d.map((x) => x.kind)).toEqual(['estimate', 'milestone', 'issue']);
    expect(d[0]).toEqual({ kind: 'estimate', version: 2, total_paise: 500_000 });
  });

  it('offers nothing on a paused job, to the professional, or for a decided estimate', () => {
    expect(openDecisions(project({ frozen: true }), [ms('submitted')], [issue('fixed')])).toEqual(
      [],
    );
    expect(openDecisions(project({ my_side: 'professional' }), [ms('submitted')], [])).toEqual([]);
    const accepted = project({
      current_estimate: {
        version: 1,
        status: 'accepted',
        total_paise: 1,
      } as Project['current_estimate'],
    });
    expect(openDecisions(accepted, [], [])).toEqual([]);
    expect(openDecisions(project({ current_estimate: null }), [], [])).toEqual([]);
  });

  it('names the professional by first word, with a fallback', () => {
    expect(firstName('Ankit Sharma Interiors')).toBe('Ankit');
    expect(firstName(null)).toBe('The professional');
  });
});
