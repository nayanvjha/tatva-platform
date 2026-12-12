import {
  ApprovalList,
  type Approval,
  HomeProjectDetail,
  HomeProjectJobList,
  HomeProjectPeople,
  HomeProjectSteps,
  type HomeProjectJob,
  type HomeProjectPerson,
  type HomeProjectStep,
  type ProjectStatus,
} from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { api, ApiError } from '@/lib/api';
import { formatDay } from '@/lib/dates';
import { useLoad } from '@/lib/design';
import { useFeatures } from '@/lib/features';
import { spineApi, spineOn } from '@/lib/project-spine';
import { space } from '@/theme';
import { APPROVAL_FACTS_COPY } from '../ApprovalFacts';
import { Button } from '../Button';
import { Checkbox } from '../Choice';
import { ProjectModeBar } from '../projects/ProjectModeBar';
import type { ProjectModeContext, ProjectModeKey } from '../projects/project-modes';
import { PushedScreen } from '../PushedScreen';
import { Banner, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { PLAN_APP } from './copy';
import { RequirementsList } from './RequirementsList';

const enc = encodeURIComponent;

/** EC-018 routes the phone reads (owner and members; another member's project is a 404). */
export const homeProjectApi = {
  people: (id: string) =>
    api.request(`/home-projects/${enc(id)}/people`, {
      schema: HomeProjectPeople,
      screenId: 'EC-J-06',
    }),
  /** W0.03: the project with its brief, readable by every member. */
  detail: (id: string) =>
    api.request(`/home-projects/${enc(id)}`, { schema: HomeProjectDetail, screenId: 'EC-J-06' }),
  /** W0.04: the project's Approvals history, newest first. */
  approvals: (id: string) =>
    api.request(`/home-projects/${enc(id)}/approvals`, {
      schema: ApprovalList,
      screenId: 'EC-J-06',
    }),
  /** W0.03: the professional jobs linked to the project. */
  jobs: (id: string) =>
    api.request(`/home-projects/${enc(id)}/jobs`, {
      schema: HomeProjectJobList,
      screenId: 'EC-J-06',
    }),
  steps: (id: string) =>
    api.request(`/home-projects/${enc(id)}/steps`, {
      schema: HomeProjectSteps,
      screenId: 'EC-J-06',
    }),
  addStep: (id: string, body: { title: string; who?: string | null }) =>
    api.request(`/home-projects/${enc(id)}/steps`, {
      method: 'POST',
      body,
      schema: HomeProjectSteps,
      screenId: 'EC-J-06',
    }),
  tick: (id: string, stepId: string, done: boolean) =>
    api.request(`/home-projects/${enc(id)}/steps/${enc(stepId)}`, {
      method: 'PATCH',
      body: { done },
      schema: HomeProjectSteps,
      screenId: 'EC-J-06',
    }),
};

/** The web's words (`TEAM_COPY`) for the same panel, so both read the same (EC-018). */
export const TEAM_APP = {
  title: 'People and checklist',
  people: 'People on this project',
  you: 'You',
  role: {
    owner: 'Owner',
    editor: 'Can edit',
    commenter: 'Can comment',
    viewer: 'Can view',
    professional: 'Professional',
  },
  invited: 'Invited, not joined yet',
  numberEnding: (last4: string) => `Number ending ${last4}`,
  someone: 'Tatva member',
  onPlans: (titles: string[]) => `On: ${titles.join(', ')}`,
  peopleHelp:
    "Invite people from a plan's Share button on a laptop or tablet. Each person sees only the plans they are on.",
  checklist: 'Checklist',
  checklistEmpty: 'No steps yet. Add the things to do, who does them and a date if you have one.',
  stepTitle: 'Step',
  stepWho: 'Who does it (optional)',
  add: 'Add step',
  adding: 'Adding step',
  due: (d: string) => `By ${d}`,
  doneBy: (name: string | null, d: string) => (name ? `Done by ${name} on ${d}` : `Done on ${d}`),
  noDateNote: 'Tatva never sets dates for you. Only the dates you type are shown.',
  datesOnComputer: 'Add a date to a step from a laptop or tablet for now.',
  readOnly: 'Only the project owner and the professional change the checklist.',
  brief: 'Brief',
  briefNone: 'No brief written yet.',
  briefReadOnly: 'Read only: the owner keeps the brief up to date.',
  requirements: (n: number) => (n > 0 ? `${n} requirements noted.` : 'No requirements noted yet.'),
  approvals: 'Approvals',
  approvalsEmpty: 'No approvals yet. Every sign-off on this project is listed here, newest first.',
  kind: {
    estimate: 'Estimate',
    plan_quote: 'Quote',
    execution: 'Plan ready to build',
    redesign: 'Room design',
    plan_version: 'Plan',
    design_version: 'Studio design',
    drawing_issue: 'Issued drawings',
    sample: 'Physical sample',
    milestone: 'Milestone',
    handover: 'Handover accepted',
  } satisfies Record<Approval['subject_kind'], string>,
  approverRole: { homeowner: 'Homeowner', professional: 'Professional' } satisfies Record<
    Approval['approver_role'],
    string
  >,
  jobs: 'Jobs',
  jobsEmpty: 'No jobs yet. When a professional starts a job for this project, it shows here.',
  professionalFallback: 'Professional',
  accepted: (v: number) => `Estimate version ${v} accepted`,
  status: {
    proposed: 'Proposed',
    active: 'In progress',
    handover: 'Handover',
    closed: 'Closed',
    cancelled: 'Cancelled',
  } satisfies Record<ProjectStatus, string>,
  archived: 'This project is archived. Restore it to change the checklist.',
  badWho: 'Write a name or a role, not a phone number.',
  blocked: 'Remove phone numbers and links from the step.',
  limit: 'This checklist has the most steps it can have.',
  failed: 'Something went wrong. Try again.',
  loadFailed: 'People and checklist could not be loaded. Try again.',
  offline: 'You are offline. Connect to change the checklist.',
} as const;

/** The words for a refused checklist write (the web's rules). */
export function stepError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'BLOCKED_TEXT') return TEAM_APP.blocked;
    if (e.code === 'VALIDATION_FAILED') return TEAM_APP.badWho;
    if (e.code === 'DESIGN_LIMIT_REACHED') return TEAM_APP.limit;
    if (e.code === 'PROJECT_ARCHIVED') return TEAM_APP.archived;
  }
  return TEAM_APP.failed;
}

function personLine(p: HomeProjectPerson): string {
  const name = p.is_me
    ? TEAM_APP.you
    : (p.first_name ?? (p.phone_last4 ? TEAM_APP.numberEnding(p.phone_last4) : TEAM_APP.someone));
  const parts = [name, TEAM_APP.role[p.role]];
  if (p.status === 'invited') parts.push(TEAM_APP.invited);
  return parts.join('. ');
}

/** W0.04: an approvals row in one line: what, version, decision in words, who and when. */
export function approvalLine(a: Approval): { title: string; detail: string } {
  return {
    title: `${TEAM_APP.kind[a.subject_kind]}, version ${a.subject_version}. ${APPROVAL_FACTS_COPY.decision[a.decision]}`,
    detail: `${a.approver_name}, ${TEAM_APP.approverRole[a.approver_role]}. ${formatDay(a.decided_at)}`,
  };
}

/** W0.03: a job in one line, read out with its status. */
export function jobLine(j: HomeProjectJob): string {
  const parts = [j.professional_name ?? TEAM_APP.professionalFallback, TEAM_APP.status[j.status]];
  if (j.accepted_estimate_version) parts.push(TEAM_APP.accepted(j.accepted_estimate_version));
  return parts.join('. ');
}

const HOME_WORDS: Record<string, string> = {
  apartment: 'Apartment',
  independent_house: 'Independent house',
  row_house: 'Row house',
  villa: 'Villa',
};

/** W0.03: the brief in one line (the same words as the web project page). */
export function briefLine(d: HomeProjectDetail): string | null {
  return d.brief ? briefSummary(d.brief) : null;
}

/** A brief in one line; also the read-only brief of a project shared with an enquiry (P2.5). */
export function briefSummary(b: NonNullable<HomeProjectDetail['brief']>): string {
  return [
    HOME_WORDS[b.home] ?? 'Home',
    `${b.bedrooms} bedroom${b.bedrooms === 1 ? '' : 's'}`,
    `${b.bathrooms} bathroom${b.bathrooms === 1 ? '' : 's'}`,
    b.kitchen === 'open' ? 'open kitchen' : 'closed kitchen',
  ].join(' · ');
}

function requirementCount(d: HomeProjectDetail): number {
  const r = d.requirements as Record<string, unknown> | null;
  if (!r) return 0;
  return Object.entries(r).filter(
    ([k, v]) =>
      !['schema', 'sources', 'city_rule_set_id'].includes(k) &&
      v !== null &&
      v !== undefined &&
      !(Array.isArray(v) && v.length === 0),
  ).length;
}

function stepLine(s: HomeProjectStep): string | undefined {
  const parts: string[] = [];
  if (s.who) parts.push(s.who);
  if (s.due_on) parts.push(TEAM_APP.due(formatDay(s.due_on)));
  if (s.done && s.done_at) parts.push(TEAM_APP.doneBy(s.done_by_first_name, formatDay(s.done_at)));
  return parts.length ? parts.join('. ') : undefined;
}

/**
 * EC-J-06 on the phone (EC-018 left it to 019): the people on a home project and its checklist.
 * Everyone on the project sees both; the owner and the project's professional tick and add steps
 * (W0.03; the server refuses anyone else). Every member also reads the brief (read-only unless
 * they own the project) and the jobs linked to the project. "Who" is words, never a phone number; Tatva never sets a date, and the phone adds
 * steps without one for now (dates are typed on a laptop or tablet). Invitations are made from a
 * plan's Share button on the web.
 *
 * P0.3 (design parity 006, 007, 023): this is the home project hub, so it carries the mode bar
 * (`ProjectModeBar`, modes in `projects/project-modes.ts`). Brief shows inline (back returns to
 * this overview); Board, Plan, Estimate, Files and Milestones open their existing screens.
 */
export function HomeProjectScreen({ id, name }: { id: string; name?: string }) {
  const offline = useOffline();
  const people = useLoad(() => homeProjectApi.people(id), `hp-people:${id}`);
  const steps = useLoad(() => homeProjectApi.steps(id), `hp-steps:${id}`);
  const detail = useLoad(() => homeProjectApi.detail(id), `hp-detail:${id}`);
  const jobs = useLoad(() => homeProjectApi.jobs(id), `hp-jobs:${id}`);
  const approvals = useLoad(() => homeProjectApi.approvals(id), `hp-approvals:${id}`);
  const [title, setTitle] = useState('');
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // P0.3: the mode bar. `mode` is the inline mode shown in place of the overview (null: overview).
  const [mode, setMode] = useState<ProjectModeKey | null>(null);
  const spine = spineOn(useFeatures());
  // Without the project spine a board is not tied to a home project, so Board is not offered.
  const boards = useLoad(
    () =>
      spine
        ? spineApi
            .assets(id, 'kind=board&limit=24')
            .then((r) =>
              r.data
                .filter((a) => a.kind === 'board' && a.available && a.ref_id)
                .map((a) => a.ref_id!),
            )
        : Promise.resolve(null),
    `hp-boards:${id}:${spine ? 1 : 0}`,
  );
  const boardIds = spine && !boards.error ? boards.data : null;
  const owner = people.data?.people.some((p) => p.is_me && p.role === 'owner') ?? false;
  // W0.03: the project's professional adds and ticks steps too.
  const canStep =
    people.data?.people.some((p) => p.is_me && (p.role === 'owner' || p.role === 'professional')) ??
    false;

  const add = async () => {
    const t = title.trim();
    if (!t) return;
    setBusy('add');
    setError(null);
    try {
      const next = await homeProjectApi.addStep(id, { title: t, who: who.trim() || null });
      steps.setData(next);
      setTitle('');
      setWho('');
    } catch (e) {
      setError(stepError(e));
    } finally {
      setBusy(null);
    }
  };
  const tick = async (s: HomeProjectStep, done: boolean) => {
    setBusy(s.id);
    setError(null);
    try {
      steps.setData(await homeProjectApi.tick(id, s.id, done));
    } catch (e) {
      setError(stepError(e));
    } finally {
      setBusy(null);
    }
  };

  const failed = (people.error && !people.data) || (steps.error && !steps.data);
  const modeCtx: ProjectModeContext = {
    projectId: id,
    planIds: detail.data ? detail.data.plans.map((p) => p.id) : null,
    jobs: jobs.data?.data ?? null,
    boardIds,
    spine,
  };
  const modeBar = <ProjectModeBar ctx={modeCtx} active={mode} onInline={setMode} />;
  const brief = (
    <>
      {detail.data ? (
        <View style={styles.block} testID="project-brief">
          <Text variant="title3" accessibilityRole="header">
            {TEAM_APP.brief}
          </Text>
          <Text variant="body">{briefLine(detail.data) ?? TEAM_APP.briefNone}</Text>
          <Text variant="caption" tone="tertiary">
            {TEAM_APP.requirements(requirementCount(detail.data))}
            {owner ? '' : ` ${TEAM_APP.briefReadOnly}`}
          </Text>
        </View>
      ) : null}
      {/* MVP-T18: the project's requirement list (Met, Open, Conflict), as on the web project page. */}
      {people.data ? <RequirementsList projectId={id} canConfirm={canStep} owner={owner} /> : null}
    </>
  );

  if (mode === 'brief') {
    return (
      <PushedScreen
        title={name ?? TEAM_APP.title}
        onBack={() => setMode(null)}
        footer={modeBar}
        footerEdge
      >
        <View testID="mode-body-brief">
          {!detail.data && !detail.error ? <Skeleton preset="row" /> : null}
          {detail.error && !detail.data ? (
            <View style={styles.block}>
              <Banner
                tone="neutral"
                title={offline ? PLAN_APP.offlineNoCache : TEAM_APP.loadFailed}
              />
              <Button label={PLAN_APP.tryAgain} variant="secondary" onPress={detail.reload} />
            </View>
          ) : null}
          {brief}
        </View>
      </PushedScreen>
    );
  }

  return (
    <PushedScreen title={name ?? TEAM_APP.title} footer={modeBar} footerEdge>
      <Text variant="title2" accessibilityRole="header">
        {TEAM_APP.title}
      </Text>
      {failed ? (
        <View style={styles.block}>
          <Banner tone="neutral" title={offline ? PLAN_APP.offlineNoCache : TEAM_APP.loadFailed} />
          <Button
            label={PLAN_APP.tryAgain}
            variant="secondary"
            onPress={() => {
              people.reload();
              steps.reload();
            }}
          />
        </View>
      ) : null}
      {!failed && (!people.data || !steps.data) ? <Skeleton preset="row" /> : null}
      {brief}
      {jobs.data ? (
        <View style={styles.block} testID="project-jobs">
          <Text variant="title3" accessibilityRole="header">
            {TEAM_APP.jobs}
          </Text>
          {jobs.data.data.length === 0 ? (
            <Text variant="small" tone="secondary">
              {TEAM_APP.jobsEmpty}
            </Text>
          ) : null}
          {jobs.data.data.map((j) => (
            <View
              key={j.id}
              style={styles.line}
              accessible
              accessibilityLabel={`${j.title}. ${jobLine(j)}`}
            >
              <Text variant="body">{j.title}</Text>
              <Text variant="caption" tone="tertiary">
                {jobLine(j)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {approvals.data ? (
        <View style={styles.block} testID="project-approvals">
          <Text variant="title3" accessibilityRole="header">
            {TEAM_APP.approvals}
          </Text>
          {approvals.data.data.length === 0 ? (
            <Text variant="small" tone="secondary">
              {TEAM_APP.approvalsEmpty}
            </Text>
          ) : null}
          {approvals.data.data.map((a) => {
            const l = approvalLine(a);
            return (
              <View
                key={a.id}
                style={styles.line}
                accessible
                accessibilityLabel={`${l.title}. ${l.detail}`}
              >
                <Text variant="body">{l.title}</Text>
                <Text variant="caption" tone="tertiary">
                  {l.detail}
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}
      {people.data ? (
        <View style={styles.block} testID="project-people">
          <Text variant="title3" accessibilityRole="header">
            {TEAM_APP.people}
          </Text>
          {people.data.people.map((p, i) => (
            <View key={`${p.role}-${i}`} style={styles.line}>
              <Text variant="body">{personLine(p)}</Text>
              {p.plans.length ? (
                <Text variant="caption" tone="tertiary">
                  {TEAM_APP.onPlans(p.plans.map((x) => x.title))}
                </Text>
              ) : null}
            </View>
          ))}
          <Text variant="caption" tone="tertiary">
            {TEAM_APP.peopleHelp}
          </Text>
        </View>
      ) : null}
      {steps.data ? (
        <View style={styles.block} testID="project-checklist">
          <Text variant="title3" accessibilityRole="header">
            {TEAM_APP.checklist}
          </Text>
          {steps.data.items.length === 0 ? (
            <Text variant="small" tone="secondary">
              {TEAM_APP.checklistEmpty}
            </Text>
          ) : null}
          {steps.data.items.map((s) => (
            <Checkbox
              key={s.id}
              label={s.title}
              description={stepLine(s)}
              checked={s.done}
              disabled={!canStep || offline || busy !== null}
              reason={!canStep ? TEAM_APP.readOnly : offline ? TEAM_APP.offline : undefined}
              onChange={(next) => void tick(s, next)}
            />
          ))}
          {canStep && steps.data.items.length < steps.data.max ? (
            <View style={styles.block}>
              <TextField
                label={TEAM_APP.stepTitle}
                value={title}
                onChangeText={setTitle}
                maxLength={120}
                testID="step-title"
              />
              <TextField
                label={TEAM_APP.stepWho}
                value={who}
                onChangeText={setWho}
                maxLength={60}
                testID="step-who"
              />
              <Text variant="caption" tone="tertiary">
                {TEAM_APP.datesOnComputer}
              </Text>
              <Button
                label={TEAM_APP.add}
                variant="secondary"
                loading={busy === 'add'}
                loadingLabel={TEAM_APP.adding}
                disabled={offline || !title.trim()}
                reason={offline ? TEAM_APP.offline : undefined}
                onPress={() => void add()}
                testID="step-add"
              />
            </View>
          ) : null}
          {canStep && steps.data.items.length >= steps.data.max ? (
            <Text variant="small" tone="secondary">
              {TEAM_APP.limit}
            </Text>
          ) : null}
          {error ? <Banner tone="danger" title={error} /> : null}
          <Text variant="caption" tone="tertiary">
            {TEAM_APP.noDateNote}
          </Text>
        </View>
      ) : null}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  line: { gap: space[2] },
});
