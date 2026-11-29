import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AiImageRun,
  EnhanceBody,
  ImageGenerateBody,
  OutpaintBody,
  UpscaleBody,
  VariationsCreate,
  WorkspaceEditCreate,
  WorkspaceEditView,
} from '../image-engine';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * G-11 image engine (API_PLAN section 4): masked edits, variations, text to image, outpaint, enhance
 * and upscale. Each is behind its `features.image_*` flag (404 FEATURE_OFF) and its `ai.capabilities`
 * switch; without an adapter set up here the answer is 503 AI_DISABLED, reason `not_set_up`.
 * Spend routes need an Idempotency-Key and fail closed when the rate store is down (503).
 */
export function registerImageEngine(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const tags = ['Image engine'];
  const security = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  const run = registry.register('AiImageRun', AiImageRun);
  const edit = registry.register('WorkspaceEditView', WorkspaceEditView);
  const spend = {
    400: error('IDEMPOTENCY_KEY_REQUIRED, VALIDATION_FAILED'),
    403: error('AI_CONSENT_REQUIRED'),
    404: error("FEATURE_OFF, NOT_FOUND (not the caller's), PROJECT_NOT_FOUND"),
    409: error('AI_RUN_IN_PROGRESS, PROJECT_ARCHIVED'),
    429: error('AI_LIMIT_REACHED, RATE_LIMITED'),
    503: error(
      'AI_DISABLED (capability_off, not_set_up, paused), SERVICE_UNAVAILABLE (rate store down)',
    ),
  };
  const project = z.object({ id: z.uuid() });
  const output = z.object({ outputId: z.uuid() });

  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/masked-edits',
    operationId: 'createWorkspaceEdit',
    summary:
      'Change one part of a version (masked) or all of it; a new ai_edit version when done (G-11)',
    tags,
    security,
    request: { params: project, body: json(WorkspaceEditCreate) },
    responses: {
      202: ok('Queued', edit),
      ...spend,
      422: error('MASK_EMPTY, MASK_FULL, MASK_SIZE'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/masked-edits/{editId}',
    operationId: 'getWorkspaceEdit',
    summary: 'One edit; its state follows its run (G-11)',
    tags,
    security,
    request: { params: z.object({ id: z.uuid(), editId: z.uuid() }) },
    responses: { 200: ok('Edit', edit), 404: error('FEATURE_OFF, NOT_FOUND') },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/variations',
    operationId: 'createVariations',
    summary: 'Two to four more takes on a version, a child of its run (G-11)',
    tags,
    security,
    request: { params: project, body: json(VariationsCreate) },
    responses: { 202: ok('Queued', run), ...spend },
  });
  registry.registerPath({
    method: 'post',
    path: '/ai/images/generate',
    operationId: 'generateImage',
    summary: 'A new picture from words (G-11)',
    tags,
    security,
    request: { body: json(ImageGenerateBody) },
    responses: { 202: ok('Queued', run), ...spend },
  });
  for (const [name, body, summary] of [
    ['outpaint', OutpaintBody, 'Widen a picture to a new shape; the original area is kept (G-11)'],
    [
      'enhance',
      EnhanceBody,
      'Improve a picture: basic is a fixed adjustment with no Tatva AI, ai is an edit call (G-11)',
    ],
    ['upscale', UpscaleBody, 'Enlarge a picture (fixed tier: enlarged, no detail added) (G-11)'],
  ] as const)
    registry.registerPath({
      method: 'post',
      path: `/ai/images/{outputId}/${name}`,
      operationId: `${name}Image`,
      summary,
      tags,
      security,
      request: { params: output, body: json(body) },
      responses: { 202: ok('Queued', run), ...spend },
    });
  registry.registerPath({
    method: 'get',
    path: '/ai/images/runs/{runId}',
    operationId: 'getImageRun',
    summary: 'An image run with its results and labels (G-11)',
    tags,
    security,
    request: { params: z.object({ runId: z.uuid() }) },
    responses: { 200: ok('Run', run), 404: error('NOT_FOUND') },
  });
}
