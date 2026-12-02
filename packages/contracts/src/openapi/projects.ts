import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  LibraryQuery,
  ProjectAsset,
  ProjectAssetCreate,
  ProjectAssetList,
  ProjectAssetListQuery,
  ProjectAssetPatch,
  ProjectCoverResult,
  ProjectImageQuery,
  ProjectMember,
  ProjectMemberInvite,
  ProjectMemberList,
  ProjectMemberPatch,
  SaveToProjectRequest,
  SaveToProjectResult,
  SpineProjectList,
} from '../project-spine';
import { HomeProjectJobList } from '../project-record';
import { Approval, ApprovalCreate, ApprovalList } from '../approvals';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * G-10 project spine (API_PLAN section 3): assets, members, invitations, the member's projects and
 * the library. Everything answers 404 FEATURE_OFF while `features.project_spine` is off, and 404
 * PROJECT_NOT_FOUND for a project the caller cannot use (never 403).
 */
export function registerProjects(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const tags = ['Projects'];
  const security = [{ session: [] }];
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const asset = registry.register('ProjectAsset', ProjectAsset);
  const assets = registry.register('ProjectAssetList', ProjectAssetList);
  const member = registry.register('ProjectMember', ProjectMember);
  const missing = error('FEATURE_OFF, PROJECT_NOT_FOUND');
  const limited = error('RATE_LIMITED');
  const project = z.object({ id: z.uuid() });
  const projectAsset = z.object({ id: z.uuid(), assetId: z.uuid() });
  const projectMember = z.object({ id: z.uuid(), memberId: z.uuid() });

  registry.registerPath({
    method: 'get',
    path: '/me/projects',
    operationId: 'listMyProjects',
    summary: 'The member’s own projects, the ones they are on, and open invitations (G-10)',
    tags,
    security,
    responses: {
      200: ok('Projects', registry.register('SpineProjectList', SpineProjectList)),
      404: missing,
      429: limited,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/me/library',
    operationId: 'getMyLibrary',
    summary:
      'Every asset across the projects the member can view, by kind, source and Made with Tatva AI (G-10)',
    tags,
    security,
    request: { query: LibraryQuery },
    responses: { 200: ok('Assets', assets), 404: missing, 429: limited },
  });
  registry.registerPath({
    method: 'get',
    path: '/home-projects/{id}/assets',
    operationId: 'listProjectAssets',
    summary: 'A project’s assets (view) (G-10)',
    tags,
    security,
    request: { params: project, query: ProjectAssetListQuery },
    responses: { 200: ok('Assets', assets), 404: missing, 429: limited },
  });
  registry.registerPath({
    method: 'post',
    path: '/home-projects/{id}/assets',
    operationId: 'createProjectAsset',
    summary:
      'Link a thing the caller can read into the project (edit); idempotent; provenance is server-written (G-10)',
    tags,
    security,
    request: { params: project, body: json(ProjectAssetCreate) },
    responses: {
      200: ok('Already in the project', asset),
      201: ok('Added', asset),
      400: error('IDEMPOTENCY_KEY_REQUIRED, VALIDATION_FAILED'),
      404: missing,
      409: error('PROJECT_ARCHIVED, IDEMPOTENCY_IN_PROGRESS'),
      422: error('ASSET_KIND_MISMATCH'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/home-projects/{id}/assets/{assetId}',
    operationId: 'updateProjectAsset',
    summary: 'Rename an asset (edit) (G-10)',
    tags,
    security,
    request: { params: projectAsset, body: json(ProjectAssetPatch) },
    responses: {
      200: ok('Asset', asset),
      404: missing,
      409: error('PROJECT_ARCHIVED'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/home-projects/{id}/assets/{assetId}',
    operationId: 'removeProjectAsset',
    summary: 'Remove an asset from the project; what it points at is untouched (edit) (G-10)',
    tags,
    security,
    request: { params: projectAsset },
    responses: {
      204: { description: 'Removed' },
      404: missing,
      409: error('PROJECT_ARCHIVED'),
      429: limited,
    },
  });
  const signed = {
    description: 'A short signed picture link (two minutes); never cached',
    headers: {
      ...requestIdHeader,
      Location: { schema: { type: 'string' as const }, description: 'Signed picture address' },
    },
  };
  registry.registerPath({
    method: 'get',
    path: '/home-projects/{id}/assets/{assetId}/image',
    operationId: 'readProjectAssetImage',
    summary:
      'The picture of an upload, room version or Tatva AI image, for someone on the project (view) (G-10)',
    tags,
    security,
    request: { params: projectAsset, query: ProjectImageQuery },
    responses: { 302: signed, 400: error('VALIDATION_FAILED'), 404: missing, 429: limited },
  });
  registry.registerPath({
    method: 'post',
    path: '/home-projects/{id}/assets/{assetId}/cover',
    operationId: 'setProjectCover',
    summary: 'Make this picture the project cover (owner or editor) (G-10)',
    tags,
    security,
    request: { params: projectAsset },
    responses: {
      200: ok('Cover', registry.register('ProjectCoverResult', ProjectCoverResult)),
      404: missing,
      409: error('PROJECT_ARCHIVED'),
      422: error('ASSET_KIND_MISMATCH'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/home-projects/{id}/cover/image',
    operationId: 'readProjectCoverImage',
    summary: 'The project cover picture, for someone on the project (view) (G-10)',
    tags,
    security,
    request: { params: project, query: ProjectImageQuery },
    responses: { 302: signed, 400: error('VALIDATION_FAILED'), 404: missing, 429: limited },
  });
  registry.registerPath({
    method: 'get',
    path: '/home-projects/{id}/approvals',
    operationId: 'listProjectApprovals',
    summary:
      'The project Approvals history, newest first, for its members: subject, version, scope, decision, approver and role, hash (W0.04)',
    tags,
    security,
    request: { params: project },
    responses: {
      200: ok('Approvals', registry.register('ApprovalList', ApprovalList)),
      404: missing,
      429: limited,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/home-projects/{id}/approvals',
    operationId: 'createProjectApproval',
    summary:
      'The owner or the project professional approves or rejects a plan or studio design version in the project (W0.04). AI3-10: a verified professional may name the design scope and the validation records read',
    tags,
    security,
    request: { params: project, body: json(ApprovalCreate) },
    responses: {
      201: ok('Recorded', registry.register('Approval', Approval)),
      400: error(
        'VALIDATION_FAILED (AI3-10: a scope on anything but a design version, by a homeowner, an unknown wording version or record id)',
      ),
      403: error(
        'FORBIDDEN (AI3-10: the professional is not verified, or a structural or construction scope is closed)',
      ),
      404: missing,
      409: error('APPROVAL_CONFLICT, APPROVAL_STALE'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/home-projects/{id}/jobs',
    operationId: 'listHomeProjectJobs',
    summary:
      'The professional jobs linked to the project, for every member (view): title, business name, status, accepted estimate version (W0.03)',
    tags,
    security,
    request: { params: project },
    responses: {
      200: ok('Jobs', registry.register('HomeProjectJobList', HomeProjectJobList)),
      404: missing,
      429: limited,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/home-projects/{id}/members',
    operationId: 'listProjectMembers',
    summary:
      'People on the project (view); only the owner sees pending numbers’ last four digits (G-10)',
    tags,
    security,
    request: { params: project },
    responses: {
      200: ok('Members', registry.register('ProjectMemberList', ProjectMemberList)),
      404: missing,
      429: limited,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/home-projects/{id}/members',
    operationId: 'inviteProjectMember',
    summary: 'Invite a phone number to a role (owner); no SMS is sent (G-10)',
    tags,
    security,
    request: { params: project, body: json(ProjectMemberInvite) },
    responses: {
      201: ok('Invited', member),
      404: missing,
      409: error('PLAN_MEMBER_EXISTS'),
      422: error('MEMBER_LIMIT_REACHED, PLAN_INVITE_OWN_NUMBER'),
      429: limited,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/home-projects/{id}/members/{memberId}',
    operationId: 'updateProjectMember',
    summary: 'Change a member’s role (owner) (G-10)',
    tags,
    security,
    request: { params: projectMember, body: json(ProjectMemberPatch) },
    responses: { 200: ok('Member', member), 404: missing, 429: limited },
  });
  registry.registerPath({
    method: 'delete',
    path: '/home-projects/{id}/members/{memberId}',
    operationId: 'removeProjectMember',
    summary: 'The owner removes a member, or a member leaves (G-10)',
    tags,
    security,
    request: { params: projectMember },
    responses: { 204: { description: 'Removed' }, 404: missing, 429: limited },
  });
  for (const answer of ['accept', 'decline'] as const)
    registry.registerPath({
      method: 'post',
      path: `/me/project-invites/{id}/${answer}`,
      operationId: answer === 'accept' ? 'acceptProjectInvite' : 'declineProjectInvite',
      summary: `The invitee ${answer}s their own open invitation (G-10)`,
      tags,
      security,
      request: { params: project },
      responses: { 200: ok('Member', member), 404: missing, 429: limited },
    });
  registry.registerPath({
    method: 'post',
    path: '/collections/items/{id}/save-to-project',
    operationId: 'saveCollectionItemToProject',
    summary: 'Save a design into a project the member can edit; idempotent (G-10)',
    tags: ['Collections', ...tags],
    security,
    request: { params: z.object({ id: z.uuid() }), body: json(SaveToProjectRequest) },
    responses: {
      200: ok('Saved', registry.register('SaveToProjectResult', SaveToProjectResult)),
      400: error('IDEMPOTENCY_KEY_REQUIRED'),
      404: error('FEATURE_OFF, COLLECTION_ITEM_NOT_FOUND, PROJECT_NOT_FOUND'),
      409: error('PROJECT_ARCHIVED'),
      429: limited,
    },
  });
}
