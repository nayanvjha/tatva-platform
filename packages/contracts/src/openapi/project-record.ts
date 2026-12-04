import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  EstimateStaleness,
  FillFromPlan,
  FillFromPlanResult,
  AcceptEstimateBody,
  AdminProjectList,
  AdminProjectListQuery,
  AdminProjectRecord,
  CancelProjectBody,
  CreateProjectBody,
  DeclineEstimateBody,
  Estimate,
  EstimateDiff,
  EstimateDraftBody,
  EstimateList,
  FillFromDesignBody,
  FillFromQuotationBody,
  LinkProjectDesignBody,
  PatchProjectBody,
  Project,
  ProjectList,
  ProjectListQuery,
  SendEstimateBody,
  AddEvidenceBody,
  ConfirmMilestoneBody,
  MilestoneDetail,
  MilestoneList,
  MoveMilestoneBody,
  NudgeProjectBody,
  ProjectEvidence,
  StartMilestoneBody,
  SubmitMilestoneBody,
  AdminOverdueIssueList,
  AdminOverdueIssueQuery,
  FixIssueBody,
  IssueDetail,
  IssueList,
  IssueListQuery,
  PatchIssueBody,
  RaiseIssueBody,
  ReopenIssueBody,
  CheckHandoverLineBody,
  CreateProjectExportBody,
  HandoverLine,
  HandoverSummary,
  ProjectExport,
  RequestHandoverBody,
  WithdrawHandoverBody,
  CloseProjectBody,
  ProjectClosure,
} from '../project-record';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Project record, Part 1 (Track A PR-1, D-PR1-11, D-PR1-17). Only the homeowner and the professional of the
 * conversation reach a project; anyone else gets NOT_FOUND (no 403 leak, as conversations). Behind
 * `features.project_record` (off): with the switch off every route answers NOT_FOUND. The routes are built in
 * PR1.2; the shapes here are the contract they answer with.
 */
export function registerProjectRecord(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const project = registry.register('Project', Project);
  const list = registry.register('ProjectList', ProjectList);
  const estimate = registry.register('Estimate', Estimate);
  const estimates = registry.register('EstimateList', EstimateList);
  const diff = registry.register('EstimateDiff', EstimateDiff);

  const tags = ['Project record'];
  const security = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const pid = z.object({ id: z.uuid() });
  const pv = z.object({ id: z.uuid(), v: z.coerce.number().int().min(1) });
  const common = {
    401: error('Signed out'),
    404: error('NOT_FOUND (not part of this project, or the switch is off)'),
    429: error('RATE_LIMITED'),
  };
  const writes = {
    409: error('PROJECT_STATE (not allowed in this state, or the pair is blocked)'),
    422: error('BLOCKED_TEXT (a phone number or a link in the text)'),
  };

  registry.registerPath({
    method: 'post',
    path: '/conversations/{id}/projects',
    operationId: 'createProject',
    summary:
      'The professional of an active conversation starts a project with an empty draft estimate',
    tags,
    security,
    request: { params: pid, body: json(CreateProjectBody) },
    responses: { 201: ok('The project', project), ...common, ...writes },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects',
    operationId: 'listProjects',
    summary: 'My projects on either side, newest activity first, cursor paged',
    tags,
    security,
    request: { query: ProjectListQuery },
    responses: { 200: ok('Projects', list), 401: error('Signed out'), 429: error('RATE_LIMITED') },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}',
    operationId: 'getProject',
    summary: 'The project, its current estimate and what needs the viewer',
    tags,
    security,
    request: { params: pid },
    responses: { 200: ok('The project', project), ...common },
  });
  registry.registerPath({
    method: 'patch',
    path: '/projects/{id}',
    operationId: 'patchProject',
    summary: 'The professional, while proposed: title and a board shared in this conversation',
    tags,
    security,
    request: { params: pid, body: json(PatchProjectBody) },
    responses: { 200: ok('The project', project), ...common, ...writes },
  });
  registry.registerPath({
    method: 'put',
    path: '/projects/{id}/design',
    operationId: 'linkProjectDesign',
    summary: 'The homeowner links one of their own designs (its newest version) or clears the link',
    tags,
    security,
    request: { params: pid, body: json(LinkProjectDesignBody) },
    responses: { 200: ok('The project', project), ...common, ...writes },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/cancel',
    operationId: 'cancelProject',
    summary: 'Either side cancels; a reason is needed once the project is active',
    tags,
    security,
    request: { params: pid, body: json(CancelProjectBody) },
    responses: { 200: ok('The project', project), ...common, ...writes },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/estimates',
    operationId: 'listEstimates',
    summary: 'Versions of the estimate (the draft only to the professional)',
    tags,
    security,
    request: { params: pid },
    responses: { 200: ok('Versions', estimates), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/estimates/{v}',
    operationId: 'getEstimate',
    summary: 'One version with its lines',
    tags,
    security,
    request: { params: pv },
    responses: { 200: ok('The version', estimate), ...common },
  });
  registry.registerPath({
    method: 'put',
    path: '/projects/{id}/estimates/draft',
    operationId: 'putEstimateDraft',
    summary: 'The professional replaces the whole draft; totals are computed by the server',
    tags,
    security,
    request: { params: pid, body: json(EstimateDraftBody) },
    responses: {
      200: ok('The draft', estimate),
      400: error('VALIDATION_FAILED'),
      ...common,
      ...writes,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/draft/fill-from-design',
    operationId: 'fillEstimateFromDesign',
    summary: 'Appends one unpriced line per object of the design version the homeowner linked',
    tags,
    security,
    request: { params: pid, body: json(FillFromDesignBody) },
    responses: { 200: ok('The draft', estimate), ...common, ...writes },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/draft/fill-from-plan',
    operationId: 'fillEstimateFromPlan',
    summary:
      "Appends one line per BOQ line of the job's plan with its measured quantity and a traceable source",
    tags,
    security,
    request: { params: pid, body: json(FillFromPlan) },
    responses: {
      200: ok('The draft with what was added and skipped', FillFromPlanResult),
      403: error('FORBIDDEN (not the job professional)'),
      ...common,
      ...writes,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/estimates/{v}/staleness',
    operationId: 'getEstimateStaleness',
    summary: 'Whether the plan changed since this version was filled from it, line by line',
    tags,
    security,
    request: { params: z.object({ id: z.uuid(), v: z.coerce.number().int().min(1) }) },
    responses: { 200: ok('The report', EstimateStaleness), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/draft/recalculate-from-plan',
    operationId: 'recalculateEstimateFromPlan',
    summary:
      "The draft's plan lines take the plan's current quantities; rates and manual lines kept",
    tags,
    security,
    request: { params: pid },
    responses: {
      200: ok('The draft', estimate),
      403: error('FORBIDDEN (not the job professional)'),
      ...common,
      ...writes,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/draft/fill-from-quotation',
    operationId: 'fillEstimateFromQuotation',
    summary:
      'Appends the lines, terms and GST of a quotation this professional sent in this conversation',
    tags,
    security,
    request: { params: pid, body: json(FillFromQuotationBody) },
    responses: { 200: ok('The draft', estimate), ...common, ...writes },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/draft/send',
    operationId: 'sendEstimate',
    summary:
      'Sends the draft as a card in the conversation; every line priced; a change reason from version 2',
    tags,
    security,
    request: { params: pid, body: json(SendEstimateBody) },
    responses: {
      200: ok('The sent version', estimate),
      ...common,
      409: error('PROJECT_STATE (not allowed in this state, or the pair is blocked)'),
      422: error(
        'BLOCKED_TEXT, or ESTIMATE_INCOMPLETE (details.reason empty, unpriced with details.line_nos, or change_reason)',
      ),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/estimates/{v}/diff',
    operationId: 'diffEstimates',
    summary: 'Lines added, removed and changed against another version, matched on line_key',
    tags,
    security,
    request: {
      params: pv,
      query: z.object({ against: z.coerce.number().int().min(1).optional() }),
    },
    responses: { 200: ok('The difference', diff), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/{v}/accept',
    operationId: 'acceptEstimate',
    summary: 'The homeowner accepts the newest sent version with the total they saw',
    tags,
    security,
    request: { params: pv, body: json(AcceptEstimateBody) },
    responses: {
      200: ok('The project', project),
      ...common,
      409: error('PROJECT_STATE, or ESTIMATE_STALE (not the newest sent version with that total)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/estimates/{v}/decline',
    operationId: 'declineEstimate',
    summary: 'The homeowner declines the newest sent version',
    tags,
    security,
    request: { params: pv, body: json(DeclineEstimateBody) },
    responses: {
      200: ok('The project', project),
      ...common,
      409: error('PROJECT_STATE, or ESTIMATE_STALE (not the newest sent version with that total)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/nudge',
    operationId: 'nudgeProject',
    summary:
      'The professional reminds the homeowner of an estimate waiting for them (a notice, no card; once a day)',
    tags,
    security,
    request: { params: pid, body: json(NudgeProjectBody) },
    responses: {
      204: { description: 'Reminder written', headers: requestIdHeader },
      ...common,
      409: error('PROJECT_STATE (nothing waits on the homeowner, or the pair is blocked)'),
    },
  });
  // Scenario 2 W4.04 agreed milestones (PR-2). An agreed amount is written down, never a payment.
  const milestoneList = registry.register('MilestoneList', MilestoneList);
  const milestoneDetail = registry.register('MilestoneDetail', MilestoneDetail);
  const pm = z.object({ id: z.uuid(), mid: z.uuid() });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/milestones',
    operationId: 'listMilestones',
    summary: 'Either side reads the agreed timeline with slip summaries and photo counts',
    tags,
    security,
    request: { params: pid },
    responses: { 200: ok('The milestones in order', milestoneList), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/milestones/{mid}',
    operationId: 'getMilestone',
    summary: 'Either side reads one milestone with its date history and photos',
    tags,
    security,
    request: { params: pm },
    responses: { 200: ok('The milestone', milestoneDetail), ...common },
  });
  for (const [action, body, summary, who] of [
    ['start', StartMilestoneBody, 'The professional starts a planned milestone', 'professional'],
    [
      'submit',
      SubmitMilestoneBody,
      'The professional submits a milestone for the homeowner to confirm',
      'professional',
    ],
    [
      'confirm',
      ConfirmMilestoneBody,
      'The homeowner confirms a submitted milestone (an approvals row; a repeat answers the confirmed milestone)',
      'homeowner',
    ],
    [
      'move',
      MoveMilestoneBody,
      'The professional moves the current date with a reason (date history, append-only)',
      'professional',
    ],
  ] as const) {
    registry.registerPath({
      method: 'post',
      path: `/projects/{id}/milestones/{mid}/${action}`,
      operationId: `${action}Milestone`,
      summary: `${summary} (${who} only; the other side reads NOT_FOUND)`,
      tags,
      security,
      request: { params: pm, body: json(body) },
      responses: {
        200: ok('The milestone', milestoneDetail),
        ...common,
        ...writes,
        400: error('VALIDATION_FAILED'),
      },
    });
  }
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/evidence',
    operationId: 'addProjectEvidence',
    summary:
      'Either side links its own project_evidence photo to a milestone or an estimate line of the job',
    tags,
    security,
    request: { params: pid, body: json(AddEvidenceBody) },
    responses: {
      201: ok('The evidence row', registry.register('ProjectEvidence', ProjectEvidence)),
      ...common,
      ...writes,
      400: error('VALIDATION_FAILED (wrong purpose, not the caller own file, unknown target)'),
    },
  });
  // Scenario 2 W4.01 snag list (PR-3). Only the owner starts and fixes; only the other side accepts or
  // reopens. No automatic accept (D-PR-11).
  const issueList = registry.register('IssueList', IssueList);
  const issueDetail = registry.register('IssueDetail', IssueDetail);
  const pi = z.object({ id: z.uuid(), iid: z.uuid() });
  const issueWrites = { ...common, ...writes, 400: error('VALIDATION_FAILED') };
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/issues',
    operationId: 'listIssues',
    summary:
      'Either side reads the snag list (newest first, overdue worked out in India time) and the rooms of the linked plan',
    tags,
    security,
    request: { params: pid, query: IssueListQuery },
    responses: { 200: ok('Snags and issues', issueList), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/issues',
    operationId: 'raiseIssue',
    summary:
      'Either side raises a snag (1 to 6 photos) or an issue on an active job, owned by one side',
    tags,
    security,
    request: { params: pid, body: json(RaiseIssueBody) },
    responses: { 201: ok('The issue', issueDetail), ...issueWrites },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/issues/{iid}',
    operationId: 'getIssue',
    summary: 'Either side reads one issue with its photos and status history',
    tags,
    security,
    request: { params: pi },
    responses: { 200: ok('The issue', issueDetail), ...common },
  });
  registry.registerPath({
    method: 'patch',
    path: '/projects/{id}/issues/{iid}',
    operationId: 'patchIssue',
    summary: 'The raiser edits an open issue',
    tags,
    security,
    request: { params: pi, body: json(PatchIssueBody) },
    responses: { 200: ok('The issue', issueDetail), ...issueWrites },
  });
  for (const [action, body, summary] of [
    ['start', null, 'The owner starts work on an open or reopened issue'],
    ['fix', FixIssueBody, 'The owner marks it fixed (a snag needs at least one fix photo)'],
    ['accept', null, 'The side that did not fix accepts it'],
    ['reopen', ReopenIssueBody, 'The side that did not fix reopens it with a reason'],
  ] as const) {
    registry.registerPath({
      method: 'post',
      path: `/projects/{id}/issues/{iid}/${action}`,
      operationId: `${action}Issue`,
      summary,
      tags,
      security,
      request: body ? { params: pi, body: json(body) } : { params: pi },
      responses: { 200: ok('The issue', issueDetail), ...issueWrites },
    });
  }
  // Scenario 2 W4.02 structured handover (PR-3). The professional requests, withdraws and checks lines;
  // either side reads the summary and asks for the pack. Acceptance and close are W4.03.
  const handoverSummary = registry.register('HandoverSummary', HandoverSummary);
  const projectExport = registry.register('ProjectExport', ProjectExport);
  const handoverWrites = {
    ...common,
    ...writes,
    400: error('VALIDATION_FAILED'),
    409: error(
      'PROJECT_STATE (details.reason not_ready with details.blocking listing open snags and other reasons; or the job state)',
    ),
  };
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/handover/request',
    operationId: 'requestHandover',
    summary:
      'The professional asks for handover of an active job: every snag and issue accepted and an estimate agreed (D-PR-13). One handover line per line of the accepted version; the homeowner gets a card and NTF-99',
    tags,
    security,
    request: { params: pid, body: json(RequestHandoverBody) },
    responses: { 200: ok('The handover summary', handoverSummary), ...handoverWrites },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/handover/withdraw',
    operationId: 'withdrawHandover',
    summary: 'The professional takes the request back; the job returns to active',
    tags,
    security,
    request: { params: pid, body: json(WithdrawHandoverBody) },
    responses: { 200: ok('The handover summary', handoverSummary), ...handoverWrites },
  });
  registry.registerPath({
    method: 'put',
    path: '/projects/{id}/handover/lines/{lineKey}',
    operationId: 'checkHandoverLine',
    summary:
      'The professional marks one line as agreed, changed or not done with a note (0 to 280); only while in handover. changed_in_version is computed by the server',
    tags,
    security,
    request: {
      params: z.object({ id: z.uuid(), lineKey: z.uuid() }),
      body: json(CheckHandoverLineBody),
    },
    responses: {
      200: ok('The line', registry.register('HandoverLine', HandoverLine)),
      ...handoverWrites,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/handover',
    operationId: 'getHandover',
    summary:
      'Either side reads the handover: lines by room with results, outstanding items (computed on read), approvals, documents, snags, milestones, the latest pack and ready',
    tags,
    security,
    request: { params: pid },
    responses: { 200: ok('The handover summary', handoverSummary), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/exports',
    operationId: 'createProjectExport',
    summary:
      'Either side asks for the handover pack PDF while the job is in handover or closed (an active export is returned again). Replaces the GET /projects/{id}/export of 33/03',
    tags,
    security,
    request: { params: pid, body: json(CreateProjectExportBody) },
    responses: {
      202: ok('The export, queued or the active one', projectExport),
      ...common,
      ...writes,
      409: error('PROJECT_STATE'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/exports/{exportId}',
    operationId: 'getProjectExport',
    summary:
      'Either side reads a pack: status, stage, progress, and when ready the file, its SHA-256 and a short signed download link',
    tags,
    security,
    request: { params: z.object({ id: z.uuid(), exportId: z.uuid() }) },
    responses: { 200: ok('The export', projectExport), ...common },
  });
  // Scenario 2 W4.03 controlled job closure (PR-3). The homeowner accepts handover, which closes the job;
  // either side reads the closure list. Closed is final; the pack stays available.
  const projectClosure = registry.register('ProjectClosure', ProjectClosure);
  registry.registerPath({
    method: 'post',
    path: '/projects/{id}/close',
    operationId: 'closeProject',
    summary:
      'The homeowner accepts handover and closes the job: only from handover with every line checked, every snag and issue accepted and every milestone confirmed. Writes the handover approval (scope execution), a project_closed card and NTF-41 to the professional. A repeat on a closed job answers the closure and writes nothing',
    tags,
    security,
    request: { params: pid, body: json(CloseProjectBody) },
    responses: {
      200: ok('The closure of the closed job', projectClosure),
      ...common,
      ...writes,
      400: error('VALIDATION_FAILED (details rule wording_changed for an old wording version)'),
      409: error(
        'PROJECT_STATE (details.reason close_blocked with details.items listing each missing kind, id and status; or the job state); ESTIMATE_STALE (the accepted version or the latest pack differs from the screen)',
      ),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/projects/{id}/closure',
    operationId: 'getProjectClosure',
    summary:
      'Either side reads the closure list: each item with done, ready, the not-done line count, the acceptance wording with the fixed no-money line, and the approval once closed',
    tags,
    security,
    request: { params: pid },
    responses: { 200: ok('The closure', projectClosure), ...common },
  });
  // ADM-PR-01, staff read only (PR1.4, D-PR1-52): every staff role, X-Access-Reason audited before data.
  const adminRecord = registry.register('AdminProjectRecord', AdminProjectRecord);
  const adminList = registry.register('AdminProjectList', AdminProjectList);
  const staffSecurity = [{ staffSession: [] }];
  const adminTags = ['Admin project record'];
  const accessReason = z.object({ 'x-access-reason': z.string().min(1) });
  const staffCommon = {
    400: error('VALIDATION_FAILED or REASON_REQUIRED'),
    401: error('No staff session, or it ended'),
    403: error('STAFF_ROLE_REQUIRED'),
    429: error('Rate limited'),
  };
  registry.registerPath({
    method: 'get',
    path: '/admin/projects',
    operationId: 'listAdminProjects',
    summary:
      'The projects of one conversation, newest first (ADM-PR-01). Audited project.list with the access reason',
    tags: adminTags,
    security: staffSecurity,
    request: { query: AdminProjectListQuery, headers: accessReason },
    responses: { 200: ok('Projects, titles and states only', adminList), ...staffCommon },
  });
  registry.registerPath({
    method: 'get',
    path: '/admin/projects/{id}',
    operationId: 'getAdminProject',
    summary:
      'A project read only (ADM-PR-01): header, every sent version with lines and totals, history. Audited project.view',
    tags: adminTags,
    security: staffSecurity,
    request: { params: pid, headers: accessReason },
    responses: {
      200: ok('The project', adminRecord),
      ...staffCommon,
      404: error('No such project (the switch does not hide staff reads)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/admin/projects/overdue-issues',
    operationId: 'listAdminOverdueIssues',
    summary:
      'ADM-PR-02: snags and issues past their due date (India time), most days overdue first. Read only, audited project.overdue_issues_view',
    tags: adminTags,
    security: staffSecurity,
    request: { query: AdminOverdueIssueQuery, headers: accessReason },
    responses: {
      200: ok('Overdue issues', registry.register('AdminOverdueIssueList', AdminOverdueIssueList)),
      ...staffCommon,
    },
  });
}
