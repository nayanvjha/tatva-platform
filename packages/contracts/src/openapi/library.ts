import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { CreateFileResult } from '../files';
import {
  CreateLibraryAsset,
  CreateLibraryLicence,
  CreateLibrarySource,
  LibraryAsset,
  LibraryAssetDetail,
  LibraryAssetList,
  LibraryAssetsQuery,
  LibraryBulkRequest,
  LibraryBulkResult,
  LibraryDuplicateList,
  LibraryDuplicatesQuery,
  LibraryImportRequest,
  LibraryImportStarted,
  LibraryLicence,
  LibraryLicenceList,
  LibraryLicencesQuery,
  LibraryRelinkRequest,
  LibrarySource,
  LibrarySourceList,
  LibraryTransitionRequest,
  LibraryUploadRequest,
  UpdateLibraryAsset,
  UpdateLibraryLicence,
  UpdateLibrarySource,
} from '../library';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * The content library in the admin realm (Track C Part 3, TC3.2; D-TC-42 to D-TC-45, D-TC-55).
 * Staff session only: every staff role reads; Operations and Super admins write. Writes need
 * `X-Action-Reason` and write one audit row; every status move also writes a library event and
 * the `library_asset_transitioned` server event. A refused move answers 409
 * `LIBRARY_TRANSITION_REFUSED` with `details.missing`.
 */
export function registerLibrary(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const source = registry.register('LibrarySource', LibrarySource);
  const sources = registry.register('LibrarySourceList', LibrarySourceList);
  const licence = registry.register('LibraryLicence', LibraryLicence);
  const licences = registry.register('LibraryLicenceList', LibraryLicenceList);
  const asset = registry.register('LibraryAsset', LibraryAsset);
  const assets = registry.register('LibraryAssetList', LibraryAssetList);
  const detail = registry.register('LibraryAssetDetail', LibraryAssetDetail);

  const tags = ['Admin Studio'];
  const staff = [{ staffSession: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const params = z.object({ id: z.uuid() });
  const read = {
    400: error('VALIDATION_FAILED'),
    401: error('No staff session, or it ended'),
    429: error('Rate limited'),
  };
  const write = {
    ...read,
    400: error('VALIDATION_FAILED (also a missing X-Action-Reason)'),
    403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
  };
  const base = '/admin/studio/library';

  registry.registerPath({
    method: 'get',
    path: `${base}/sources`,
    operationId: 'listLibrarySources',
    summary: 'Every content source, newest first',
    tags,
    security: staff,
    responses: { 200: ok('The sources', sources), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/sources`,
    operationId: 'createLibrarySource',
    summary: 'A content source (Operations, reason R); member and Tatva AI channels are refused',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateLibrarySource) },
    responses: {
      201: ok('The source', source),
      ...write,
      422: error('LIBRARY_CHANNEL_REFUSED (member, ai_generated, never-list name)'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/sources/{id}`,
    operationId: 'updateLibrarySource',
    summary: 'Pause or end a source, or edit its notes (Operations, reason R)',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(UpdateLibrarySource) },
    responses: { 200: ok('The source', source), ...write, 404: error('LIBRARY_SOURCE_NOT_FOUND') },
  });

  registry.registerPath({
    method: 'get',
    path: `${base}/licences`,
    operationId: 'listLibraryLicences',
    summary: 'Licences, newest first, optionally for one source',
    tags,
    security: staff,
    request: { query: LibraryLicencesQuery },
    responses: { 200: ok('The licences', licences), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/licences`,
    operationId: 'createLibraryLicence',
    summary: 'A licence with its allowed uses (Operations, reason R); the terms never change',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateLibraryLicence) },
    responses: {
      201: ok('The licence', licence),
      ...write,
      404: error('LIBRARY_SOURCE_NOT_FOUND'),
      422: error('LIBRARY_CHANNEL_REFUSED (never-list URL)'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/licences/{id}`,
    operationId: 'updateLibraryLicence',
    summary: 'Bring the expiry earlier, move the review date or edit the takedown contact',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(UpdateLibraryLicence) },
    responses: {
      200: ok('The licence', licence),
      ...write,
      404: error('LIBRARY_LICENCE_NOT_FOUND'),
      409: error('LICENCE_IMMUTABLE'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: `${base}/assets`,
    operationId: 'listLibraryAssets',
    summary: 'Assets by status, channel, source, category or nearing expiry, a page of 50',
    tags,
    security: staff,
    request: { query: LibraryAssetsQuery },
    responses: { 200: ok('A page of 50', assets), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assets`,
    operationId: 'createLibraryAsset',
    summary: 'A research reference (URL kept as text, never fetched) or a licensed asset',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateLibraryAsset) },
    responses: {
      201: ok('The asset', asset),
      ...write,
      404: error('LIBRARY_SOURCE_NOT_FOUND or LIBRARY_LICENCE_NOT_FOUND'),
      409: error('LIBRARY_TRANSITION_REFUSED with details.missing'),
      422: error('LIBRARY_CHANNEL_REFUSED (ai_concept)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/assets/{id}`,
    operationId: 'getLibraryAsset',
    summary: 'The asset with its source, licence, file rights and event history',
    tags,
    security: staff,
    request: { params },
    responses: { 200: ok('The asset', detail), ...read, 404: error('LIBRARY_ASSET_NOT_FOUND') },
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/assets/{id}`,
    operationId: 'updateLibraryAsset',
    summary: 'Edit metadata (Operations, reason R); the expiry only earlier once published',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(UpdateLibraryAsset) },
    responses: {
      200: ok('The asset', asset),
      ...write,
      404: error('LIBRARY_ASSET_NOT_FOUND, LIBRARY_SOURCE_NOT_FOUND or STUDIO_CATEGORY_NOT_FOUND'),
      409: error('INVALID_STATE or STUDIO_CATEGORY_NOT_ACTIVE'),
      422: error('LIBRARY_CHANNEL_REFUSED (ai_concept)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assets/{id}/relink`,
    operationId: 'relinkLibraryAsset',
    summary: 'Link a new licence; the asset returns to review and its design is hidden (C1)',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(LibraryRelinkRequest) },
    responses: {
      200: ok('The asset', asset),
      ...write,
      404: error('LIBRARY_ASSET_NOT_FOUND or LIBRARY_LICENCE_NOT_FOUND'),
      409: error('LICENCE_EXPIRED or LIBRARY_TRANSITION_REFUSED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assets/{id}/upload`,
    operationId: 'uploadLibraryAsset',
    summary: 'A presigned upload of the library file, owned by the library holder (reason R)',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(LibraryUploadRequest) },
    responses: {
      201: ok('The presigned upload', CreateFileResult),
      ...write,
      404: error('LIBRARY_ASSET_NOT_FOUND'),
      409: error('INVALID_STATE (not licensed)'),
      413: error('FILE_TOO_LARGE'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assets/{id}/upload/complete`,
    operationId: 'completeLibraryUpload',
    summary: 'Confirm the upload: J-12 is queued and the asset moves to uploaded (reason R)',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('The asset', asset),
      ...write,
      404: error('LIBRARY_ASSET_NOT_FOUND'),
      409: error('INVALID_STATE, UPLOAD_MISSING or LIBRARY_TRANSITION_REFUSED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assets/{id}/transition`,
    operationId: 'transitionLibraryAsset',
    summary: 'One status move along the graph (Operations, reason C1); publish makes the design',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(LibraryTransitionRequest) },
    responses: {
      200: ok('The asset', asset),
      ...write,
      404: error('LIBRARY_ASSET_NOT_FOUND'),
      409: error('LIBRARY_TRANSITION_REFUSED with details.missing'),
    },
  });
  // TC3.5 (D-TC-54, D-TC-55): bulk moves, the duplicate mark and the duplicates list.
  const bulk = registry.register('LibraryBulkResult', LibraryBulkResult);
  registry.registerPath({
    method: 'post',
    path: `${base}/assets/bulk`,
    operationId: 'bulkLibraryAssets',
    summary:
      'A category or status move on up to 200 assets, one transaction each (Operations, reason C1); a move needing a new licence is refused per id',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(LibraryBulkRequest) },
    responses: {
      200: ok('One result per id', bulk),
      ...write,
      404: error('STUDIO_CATEGORY_NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/assets/{id}/clear-duplicate`,
    operationId: 'clearLibraryDuplicate',
    summary:
      'Clear the duplicate mark that holds approval; what it pointed at is kept on the asset (Operations, reason C1)',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('The asset', asset),
      ...write,
      404: error('LIBRARY_ASSET_NOT_FOUND'),
      409: error('INVALID_STATE (not marked, or removed or rejected)'),
    },
  });
  const duplicates = registry.register('LibraryDuplicateList', LibraryDuplicateList);
  registry.registerPath({
    method: 'get',
    path: `${base}/duplicates`,
    operationId: 'listLibraryDuplicates',
    summary:
      'sha256 and pHash pairs between library files and library files, portfolio files or removed content',
    tags,
    security: staff,
    request: { query: LibraryDuplicatesQuery },
    responses: { 200: ok('A page of pairs', duplicates), ...read },
  });
  // TC3.4 (D-TC-51): the import job J-36, super admin only, fixture adapter only in this Part.
  const started = registry.register('LibraryImportStarted', LibraryImportStarted);
  registry.registerPath({
    method: 'post',
    path: `${base}/import`,
    operationId: 'startLibraryImport',
    summary:
      'Queue one import run from a licensed provider (Super admin, reason R); refused in production and while features.licensed_content is off',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(LibraryImportRequest) },
    responses: {
      202: ok('The run was queued', started),
      ...write,
      409: error('LIBRARY_IMPORT_REFUSED with details.reason'),
    },
  });
}
