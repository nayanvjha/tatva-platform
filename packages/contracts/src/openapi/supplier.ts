import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminCatalogueIngestJob,
  AdminCatalogueIngestJobList,
  AdminCatalogueIngestReport,
  CatalogueSheetPreview,
  PreviewCatalogueSheet,
} from '../catalogue-ingest';
import {
  AddSupplierMember,
  AdminSupplierMember,
  AdminSupplierMemberList,
  AdminSupplierProfile,
  AskSupplier,
  CatalogueSupplierPage,
  ProposeSupplierProfile,
  RemoveSupplierMember,
  ReplySupplierEnquiry,
  SendBackSupplierProfile,
  StartSupplierImport,
  SupplierEnquiryList,
  SupplierEnquiryThread,
  SupplierHome,
  SupplierMe,
  SupplierProductList,
  SupplierProfile,
  SupplierSourceList,
  SupplierTeam,
} from '../supplier-portal';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

type Method = 'get' | 'post' | 'put';
interface Row {
  method: Method;
  path: string;
  operationId: string;
  summary: string;
  params?: z.ZodObject;
  body?: z.ZodType;
  status: 200 | 201;
  out: z.ZodType;
  errors?: Record<number, ResponseConfig>;
}

/**
 * EC-017 (0.113.0, TATVA-DOCS/36 Prompt 017): the supplier area (`/supplier/*`, member realm, web
 * session or bearer; 404 while `supplier_onboarding` is off, 403 `SUPPLIER_NOT_MEMBER` for an
 * account that is not a live member), "Ask the supplier" for members, the public supplier page and
 * the staff member and profile routes. No route carries a review, rating or price.
 */
export function registerSupplier(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const id = z.object({ id: z.uuid() });
  const session = [{ session: [] }];
  const memberErrors = {
    400: error('VALIDATION_FAILED'),
    401: error('Signed out'),
    404: error('NOT_FOUND (switched off, or not this organisation)'),
    429: error('RATE_LIMITED'),
  };
  const thread = registry.register('SupplierEnquiryThread', SupplierEnquiryThread);
  const enquiries = registry.register('SupplierEnquiryList', SupplierEnquiryList);

  const supplierRows: Row[] = [
    {
      method: 'get',
      path: '/me',
      operationId: 'supplierMe',
      summary: 'Who is signed in, for which supplier',
      status: 200,
      out: registry.register('SupplierMe', SupplierMe),
    },
    {
      method: 'get',
      path: '/home',
      operationId: 'supplierHome',
      summary: 'What needs attention, and counts from stored records (EC-SU-01)',
      status: 200,
      out: registry.register('SupplierHome', SupplierHome),
    },
    {
      method: 'get',
      path: '/profile',
      operationId: 'supplierProfile',
      summary: 'The published profile and any change waiting for staff (EC-SU-02)',
      status: 200,
      out: registry.register('SupplierProfile', SupplierProfile),
    },
    {
      method: 'put',
      path: '/profile',
      operationId: 'proposeSupplierProfile',
      summary: 'Propose a profile change; staff publish it',
      body: ProposeSupplierProfile,
      status: 200,
      out: SupplierProfile,
    },
    {
      method: 'get',
      path: '/products',
      operationId: 'supplierProducts',
      summary: "The organisation's products with their review state (EC-SU-05)",
      status: 200,
      out: registry.register('SupplierProductList', SupplierProductList),
    },
    {
      method: 'get',
      path: '/sources',
      operationId: 'supplierSources',
      summary: 'Sources a sheet can be uploaded to, and whether a permission is on file',
      status: 200,
      out: registry.register('SupplierSourceList', SupplierSourceList),
    },
    {
      method: 'get',
      path: '/team',
      operationId: 'supplierTeam',
      summary: "The organisation's members (EC-SU-08)",
      status: 200,
      out: registry.register('SupplierTeam', SupplierTeam),
    },
    {
      method: 'post',
      path: '/imports/preview',
      operationId: 'previewSupplierSheet',
      summary: 'Read the columns of a sheet and suggest a mapping',
      body: PreviewCatalogueSheet,
      status: 200,
      out: CatalogueSheetPreview,
      errors: { 413: error('FILE_TOO_LARGE'), 422: error('CATALOGUE_INGEST_FILE') },
    },
    {
      method: 'post',
      path: '/imports',
      operationId: 'startSupplierImport',
      summary: 'Upload a sheet to the own source; products wait for staff review (EC-SU-03)',
      body: StartSupplierImport,
      status: 201,
      out: AdminCatalogueIngestJob,
      errors: {
        409: error('CATALOGUE_INGEST_NOT_PERMITTED'),
        413: error('FILE_TOO_LARGE'),
        422: error('CATALOGUE_INGEST_FILE'),
      },
    },
    {
      method: 'get',
      path: '/imports',
      operationId: 'supplierImports',
      summary: "The organisation's imports",
      status: 200,
      out: AdminCatalogueIngestJobList,
    },
    {
      method: 'get',
      path: '/imports/{id}',
      operationId: 'supplierImportReport',
      summary: 'One import with each row and what to fix (EC-SU-04)',
      params: id,
      status: 200,
      out: AdminCatalogueIngestReport,
    },
    {
      method: 'post',
      path: '/imports/{id}/run',
      operationId: 'runSupplierImport',
      summary: 'Upload a completed check for real',
      params: id,
      status: 200,
      out: AdminCatalogueIngestJob,
      errors: { 409: error('CATALOGUE_INGEST_STATE or CATALOGUE_INGEST_NOT_PERMITTED') },
    },
    {
      method: 'get',
      path: '/enquiries',
      operationId: 'supplierEnquiries',
      summary: 'Enquiries from members (EC-SU-06)',
      status: 200,
      out: enquiries,
    },
    {
      method: 'get',
      path: '/enquiries/{id}',
      operationId: 'supplierEnquiry',
      summary: 'One enquiry with its messages',
      params: id,
      status: 200,
      out: thread,
    },
    {
      method: 'post',
      path: '/enquiries/{id}/replies',
      operationId: 'replySupplierEnquiry',
      summary: 'Answer an enquiry',
      params: id,
      body: ReplySupplierEnquiry,
      status: 201,
      out: thread,
      errors: { 409: error('SUPPLIER_ENQUIRY_CLOSED') },
    },
    {
      method: 'post',
      path: '/enquiries/{id}/close',
      operationId: 'closeSupplierEnquiry',
      summary: 'Close an enquiry',
      params: id,
      status: 200,
      out: thread,
    },
  ];
  for (const r of supplierRows)
    registry.registerPath({
      method: r.method,
      path: `/supplier${r.path}`,
      operationId: r.operationId,
      summary: r.summary,
      tags: ['Supplier'],
      security: session,
      request: {
        ...(r.params ? { params: r.params } : {}),
        ...(r.body ? { body: json(r.body) } : {}),
      },
      responses: {
        [r.status]: ok(r.summary, r.out),
        ...(r.errors ?? {}),
        ...memberErrors,
        403: error('SUPPLIER_NOT_MEMBER or CSRF_REJECTED'),
      },
    });

  registry.registerPath({
    method: 'post',
    path: '/catalogue/items/{id}/enquiries',
    operationId: 'askSupplier',
    summary:
      'Ask the supplier about a listed product, with consent to share first name and question',
    tags: ['Catalogue'],
    security: session,
    request: { params: id, body: json(AskSupplier) },
    responses: {
      201: ok('The enquiry with its messages', thread),
      409: error('SUPPLIER_NOT_ENQUIRABLE'),
      ...memberErrors,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/me/supplier-enquiries',
    operationId: 'myQuestionsToSuppliers',
    summary: 'The member’s enquiries to suppliers',
    tags: ['Catalogue'],
    security: session,
    responses: { 200: ok('Newest first', enquiries), ...memberErrors },
  });
  registry.registerPath({
    method: 'get',
    path: '/me/supplier-enquiries/{id}',
    operationId: 'myQuestionToSupplier',
    summary: 'One enquiry with the supplier’s replies',
    tags: ['Catalogue'],
    security: session,
    request: { params: id },
    responses: { 200: ok('The enquiry', thread), ...memberErrors },
  });
  registry.registerPath({
    method: 'post',
    path: '/me/supplier-enquiries/{id}/replies',
    operationId: 'replyToSupplier',
    summary: 'Write again in an open enquiry',
    tags: ['Catalogue'],
    security: session,
    request: { params: id, body: json(ReplySupplierEnquiry) },
    responses: {
      201: ok('The enquiry', thread),
      409: error('SUPPLIER_ENQUIRY_CLOSED'),
      ...memberErrors,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/catalogue/suppliers/{slug}',
    operationId: 'getCatalogueSupplierPage',
    summary: 'An active supplier’s public page; no contact details, reviews or prices (EC-P-07)',
    tags: ['Catalogue'],
    security: [],
    request: { params: z.object({ slug: z.string() }) },
    responses: {
      200: ok(
        'The supplier page',
        registry.register('CatalogueSupplierPage', CatalogueSupplierPage),
      ),
      404: error('NOT_FOUND (off, not active, or no such supplier)'),
      429: error('RATE_LIMITED'),
    },
  });

  // Staff --------------------------------------------------------------------------------------
  const staff = [{ staffSession: [] }];
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const base = '/admin/studio/catalogue';
  const read = { 401: error('No staff session, or it ended'), 429: error('Rate limited') };
  const write = {
    ...read,
    400: error('VALIDATION_FAILED (also a missing X-Action-Reason)'),
    403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
    404: error('NOT_FOUND'),
  };
  const member = registry.register('AdminSupplierMember', AdminSupplierMember);
  const profile = registry.register('AdminSupplierProfile', AdminSupplierProfile);
  const staffRows: Row[] = [
    {
      method: 'get',
      path: '/suppliers/{id}/members',
      operationId: 'adminSupplierMembers',
      summary: "A supplier's members",
      params: id,
      status: 200,
      out: registry.register('AdminSupplierMemberList', AdminSupplierMemberList),
    },
    {
      method: 'post',
      path: '/suppliers/{id}/members',
      operationId: 'addSupplierMember',
      summary: 'Add a member by phone number; linked when they sign in',
      params: id,
      body: AddSupplierMember,
      status: 201,
      out: member,
      errors: { 409: error('SUPPLIER_MEMBER_TAKEN or INVALID_STATE') },
    },
    {
      method: 'post',
      path: '/supplier-members/{id}/remove',
      operationId: 'removeSupplierMember',
      summary: 'Remove a member at once, with a reason',
      params: id,
      body: RemoveSupplierMember,
      status: 200,
      out: member,
      errors: { 409: error('INVALID_STATE') },
    },
    {
      method: 'get',
      path: '/suppliers/{id}/profile',
      operationId: 'adminSupplierProfile',
      summary: 'The published profile and the change waiting',
      params: id,
      status: 200,
      out: profile,
    },
    {
      method: 'post',
      path: '/suppliers/{id}/profile/publish',
      operationId: 'publishSupplierProfile',
      summary: 'Publish the waiting change as the supplier wrote it',
      params: id,
      status: 200,
      out: profile,
      errors: { 409: error('INVALID_STATE (nothing waiting)') },
    },
    {
      method: 'post',
      path: '/suppliers/{id}/profile/send-back',
      operationId: 'sendBackSupplierProfile',
      summary: 'Send the waiting change back with a note',
      params: id,
      body: SendBackSupplierProfile,
      status: 200,
      out: profile,
      errors: { 409: error('INVALID_STATE (nothing waiting)') },
    },
  ];
  for (const r of staffRows) {
    const isRead = r.method === 'get';
    registry.registerPath({
      method: r.method,
      path: `${base}${r.path}`,
      operationId: r.operationId,
      summary: r.summary,
      tags: ['Admin Studio'],
      security: staff,
      request: {
        ...(r.params ? { params: r.params } : {}),
        ...(isRead ? {} : { headers: actionReason }),
        ...(r.body ? { body: json(r.body) } : {}),
      },
      responses: {
        [r.status]: ok(r.summary, r.out),
        ...(r.errors ?? {}),
        ...(isRead ? read : write),
      },
    });
  }
}
