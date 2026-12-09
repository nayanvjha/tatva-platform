import type { Milestone, Project, ProjectIssue } from '@tatva/contracts';

/**
 * MVP-T16: the homeowner's decisions on a job (a project record) on the web, with the phone's own
 * words (apps/mobile project-record copy), so the same decision reads the same on both. The web
 * calls the same routes the phone calls; nothing here decides who may act: the API does.
 */
export const JOB_COPY = {
  heading: 'Decisions waiting for you',
  none: 'Nothing is waiting for you on this job.',
  back: 'Back to the project',
  gone: 'This job is not available.',
  failed: 'This job could not be loaded. Try again later.',
  loading: 'Loading',
  frozen: 'This job is paused. You can read it, but nothing can be decided now.',
  estimate: {
    title: (v: number) => `Estimate, version ${v}`,
    accept: 'Accept estimate',
    acceptTitle: 'Accept this estimate?',
    subject: (title: string) => `Estimate for ${title}`,
    accepting: 'Accepting',
    accepted: 'Estimate accepted',
    decline: 'Decline this version',
    declineTitle: (v: number) => `Decline version ${v}?`,
    declineBody: (first: string) =>
      `${first} will be told you asked for changes. A new version can follow.`,
    declineConfirm: 'Decline',
    declining: 'Declining',
    declined: 'Estimate declined',
    stale: (first: string) =>
      `${first} sent a newer version while you were reading. Nothing was accepted.`,
  },
  milestone: {
    title: (t: string) => `Milestone: ${t}`,
    confirm: 'Confirm milestone',
    confirmTitle: 'Confirm this milestone?',
    confirming: 'Confirming',
    confirmed: 'Milestone confirmed',
  },
  issue: {
    title: (t: string) => `Fixed snag: ${t}`,
    accept: 'Accept the fix',
    acceptTitle: 'Accept this fix?',
    acceptBody: 'The snag is closed as fixed. If it comes back, add a new snag.',
    accepting: 'Accepting',
    accepted: 'Fix accepted',
    reopen: 'Reopen',
    reopenTitle: 'Reopen this snag?',
    reopenBody: (first: string) => `${first} is told your reason and asked to fix it again.`,
    reason: 'Reason',
    reasonHelp: 'Write at least 5 characters. No phone numbers or links.',
    reasonShort: 'Write at least 5 characters.',
    reopening: 'Reopening',
    reopened: 'Reopened',
  },
  error: 'That did not go through. Try again.',
  notYet: 'Not yet',
} as const;

export const REOPEN_REASON_MIN = 5;

/** The first word of the professional's name, as the phone writes it ("Ankit"). */
export const firstName = (name: string | null): string =>
  name?.trim().split(/\s+/)[0] || 'The professional';

export type Decision =
  | { kind: 'estimate'; version: number; total_paise: number }
  | { kind: 'milestone'; milestone: Milestone }
  | { kind: 'issue'; issue: ProjectIssue };

/**
 * What the homeowner can decide now: a sent estimate, a submitted milestone, and a snag the other
 * side marked fixed. Nothing on a paused (blocked) job, and nothing for the professional's side.
 */
export function openDecisions(
  project: Project,
  milestones: Milestone[],
  issues: ProjectIssue[],
): Decision[] {
  if (project.frozen || project.my_side !== 'homeowner') return [];
  const out: Decision[] = [];
  const e = project.current_estimate;
  if (e && e.status === 'sent')
    out.push({ kind: 'estimate', version: e.version, total_paise: e.total_paise });
  for (const m of milestones)
    if (m.status === 'submitted') out.push({ kind: 'milestone', milestone: m });
  for (const i of issues)
    if (i.status === 'fixed' && i.fixed_by !== 'homeowner') out.push({ kind: 'issue', issue: i });
  return out;
}
