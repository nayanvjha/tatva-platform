import { describe, expect, it } from 'vitest';
import {
  AddPortfolioImage,
  AdminReviewItem,
  CreatePortfolioProject,
  DeleteImageQuery,
  ERROR_STATUS,
  ImageCrop,
  PortfolioImage,
  PortfolioImageOrder,
  PortfolioProjectDetail,
  PortfolioProjectOwn,
  ProfessionalSelf,
  ProjectPublicReason,
  PublicReason,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_NAMES,
  SERVER_EVENT_PROPS,
  UpdatePortfolioImage,
  UpdatePortfolioProject,
} from './index';
import { buildOpenApiDocument } from './openapi/document';

const ID = '3f8e8a4e-2b1c-4d8e-9a57-0f6c2d1b7e10';
const ID2 = '9b2d1c3e-4f5a-4b6c-8d7e-0a1b2c3d4e5f';
const AT = '2026-10-16T08:00:00.000Z';

const image = {
  id: ID,
  file_id: ID2,
  caption: null,
  crop: null,
  pair: null,
  sort_order: 1,
  file_state: {
    scan_status: 'clean',
    moderation_status: 'pending',
    ready: false,
    stage: 'waiting_for_review',
  },
  hidden: false,
  is_cover: true,
  thumb_url: 'https://s3.example.test/thumb',
  display_url: 'https://s3.example.test/display',
};

const own = {
  id: ID,
  title: 'Modular kitchen',
  status: 'draft',
  moderation_hidden: false,
  public: false,
  public_reason: 'draft',
  cover_image_url: null,
  room_type: 'kitchen',
  locality: { id: ID2, name: 'Sector 56' },
  year: 2026,
  image_count: 3,
  ready_image_count: 0,
  held_image_count: 0,
  checking_image_count: 3,
  ai_edited: false,
  rights_confirmed: true,
  sort_order: 1,
  first_published_at: null,
  published_at: null,
  created_at: AT,
  updated_at: AT,
};

describe('portfolio errors', () => {
  it('adds CATEGORY_NOT_HELD as 422 and keeps the portfolio statuses', () => {
    expect(ERROR_STATUS.CATEGORY_NOT_HELD).toBe(422);
    expect(ERROR_STATUS.CANNOT_PUBLISH).toBe(422);
    expect(ERROR_STATUS.PROJECT_HELD).toBe(409);
    expect(ERROR_STATUS.LIMIT_REACHED).toBe(409);
    expect(ERROR_STATUS.ORDER_MISMATCH).toBe(409);
    expect(ERROR_STATUS.PAIR_INVALID).toBe(422);
    expect(ERROR_STATUS.PUBLISHING_SUSPENDED).toBe(403);
  });
});

describe('portfolio schemas', () => {
  it('keeps crops inside the photo', () => {
    const ok = { x: 0.1, y: 0.2, w: 0.5, h: 0.5, aspect: '4:3' };
    expect(ImageCrop.safeParse(ok).success).toBe(true);
    expect(ImageCrop.safeParse({ x: 0, y: 0, w: 1, h: 1, aspect: '1:1' }).success).toBe(true);
    expect(ImageCrop.safeParse({ ...ok, x: 0.6 }).success).toBe(false);
    expect(ImageCrop.safeParse({ ...ok, y: 0.6 }).success).toBe(false);
    expect(ImageCrop.safeParse({ ...ok, w: 0 }).success).toBe(false);
    expect(ImageCrop.safeParse({ ...ok, x: -0.1 }).success).toBe(false);
    expect(ImageCrop.safeParse({ ...ok, aspect: '16:9' }).success).toBe(false);
    expect(ImageCrop.safeParse({ ...ok, rotate: 90 }).success).toBe(false);
  });

  it('validates project create and update strictly', () => {
    expect(CreatePortfolioProject.safeParse({ title: 'Kitchen' }).success).toBe(true);
    expect(CreatePortfolioProject.safeParse({ title: 'Ki' }).success).toBe(false);
    expect(CreatePortfolioProject.safeParse({ title: 'x'.repeat(81) }).success).toBe(false);
    expect(CreatePortfolioProject.safeParse({ title: 'Kitchen', status: 'draft' }).success).toBe(
      false,
    );
    expect(
      CreatePortfolioProject.safeParse({ title: 'Kitchen', service_ids: Array(21).fill(ID) })
        .success,
    ).toBe(false);
    expect(
      CreatePortfolioProject.safeParse({ title: 'Kitchen', description: 'x'.repeat(601) }).success,
    ).toBe(false);
    expect(CreatePortfolioProject.safeParse({ title: 'Kitchen', year: 1979 }).success).toBe(false);
    expect(UpdatePortfolioProject.safeParse({}).success).toBe(false);
    expect(UpdatePortfolioProject.safeParse({ status: 'published' }).success).toBe(true);
    expect(UpdatePortfolioProject.safeParse({ status: 'held_for_review' }).success).toBe(false);
    expect(UpdatePortfolioProject.safeParse({ cover_image_id: null, year: null }).success).toBe(
      true,
    );
    expect(UpdatePortfolioProject.safeParse({ title: null }).success).toBe(false);
  });

  it('validates image inputs strictly', () => {
    expect(AddPortfolioImage.safeParse({ file_id: ID }).success).toBe(true);
    expect(AddPortfolioImage.safeParse({ file_id: ID, caption: 'x'.repeat(301) }).success).toBe(
      false,
    );
    expect(
      AddPortfolioImage.safeParse({ file_id: ID, pair: { role: 'before', with_image_id: ID2 } })
        .success,
    ).toBe(true);
    expect(AddPortfolioImage.safeParse({ file_id: ID, url: 'x' }).success).toBe(false);
    expect(UpdatePortfolioImage.safeParse({}).success).toBe(false);
    expect(UpdatePortfolioImage.safeParse({ caption: null, crop: null }).success).toBe(true);
    expect(PortfolioImageOrder.safeParse({ image_ids: [ID, ID2] }).success).toBe(true);
    expect(PortfolioImageOrder.safeParse({ image_ids: [ID, ID] }).success).toBe(false);
    expect(PortfolioImageOrder.safeParse({ image_ids: [] }).success).toBe(false);
    expect(DeleteImageQuery.safeParse({ then_status: 'hidden' }).success).toBe(true);
    expect(DeleteImageQuery.safeParse({ then_status: 'published' }).success).toBe(false);
  });

  it('describes images with a derived stage and owner links', () => {
    expect(PortfolioImage.safeParse(image).success).toBe(true);
    expect(
      PortfolioImage.safeParse({ ...image, file_state: { ...image.file_state, stage: 'queued' } })
        .success,
    ).toBe(false);
  });

  it('types the project list, detail and the self view', () => {
    expect(PortfolioProjectOwn.safeParse(own).success).toBe(true);
    expect(PortfolioProjectOwn.safeParse({ ...own, caption: 'x' }).success).toBe(false);
    const detail = {
      id: ID,
      title: 'Modular kitchen',
      description: null,
      category: { id: ID2, name: 'Interior designer' },
      category_held: true,
      services: [],
      room_type: null,
      locality: null,
      year: null,
      ai_edited: false,
      rights_confirmed: false,
      status: 'draft',
      moderation_hidden: false,
      public: false,
      public_reason: 'draft',
      cover_image_id: null,
      images: [image],
      publishable: false,
      unmet_reasons: ['IMAGES_NOT_READY', 'RIGHTS_NOT_CONFIRMED'],
      first_published_at: null,
      published_at: null,
      created_at: AT,
      updated_at: AT,
    };
    expect(PortfolioProjectDetail.safeParse(detail).success).toBe(true);
    const projects = ProfessionalSelf.shape.projects;
    expect(projects.safeParse([own]).success).toBe(true);
    expect(projects.safeParse([{}]).success).toBe(false);
    expect(ProfessionalSelf.shape.own_projects.safeParse([own]).success).toBe(true);
  });

  it('keeps the project public reasons a superset of the owner reasons', () => {
    for (const reason of PublicReason.options) {
      expect(ProjectPublicReason.options).toContain(reason);
    }
  });
});

describe('server events', () => {
  it('names the five portfolio events and their entity id', () => {
    const portfolio = SERVER_EVENT_NAMES.filter((n) => n.startsWith('portfolio_'));
    expect([...portfolio].sort()).toEqual([
      'portfolio_created',
      'portfolio_deleted',
      'portfolio_hidden',
      'portfolio_image_added',
      'portfolio_published',
    ]);
    for (const name of portfolio) expect(SERVER_EVENT_ENTITY[name]).toBe('project_id');
  });

  it('carries ids, counts and booleans only: free text and extra props are refused', () => {
    const valid: Record<string, Record<string, unknown>> = {
      portfolio_created: {
        professional_id: ID,
        project_id: ID2,
        has_locality: true,
        ai_edited: false,
        source_screen_id: 'P-05',
      },
      portfolio_image_added: {
        professional_id: ID,
        project_id: ID2,
        image_count_after: 3,
        is_held_for_review: false,
        is_pair: false,
      },
      portfolio_published: {
        professional_id: ID,
        project_id: ID2,
        image_count: 3,
        is_first_published: true,
        days_since_created: 0,
        rights_confirmed: true,
      },
      portfolio_hidden: { professional_id: ID, project_id: ID2, is_moderation: false },
      portfolio_deleted: { professional_id: ID, project_id: ID2, was_published: true },
    };
    for (const name of SERVER_EVENT_NAMES.filter((n) => n.startsWith('portfolio_'))) {
      const schema = SERVER_EVENT_PROPS[name];
      const props = valid[name]!;
      expect(schema.safeParse(props).success).toBe(true);
      expect(schema.safeParse({ ...props, title: 'Kitchen' }).success).toBe(false);
      for (const key of Object.keys(props)) {
        expect({
          name,
          key,
          ok: schema.safeParse({ ...props, [key]: 'Asha kitchen' }).success,
        }).toEqual({ name, key, ok: false });
      }
    }
  });
});

describe('portfolio openapi', () => {
  it('registers the nine owner operations', () => {
    const paths = buildOpenApiDocument().paths ?? {};
    const base = '/professionals/me/portfolio-projects';
    const operations = [
      ['get', base],
      ['post', base],
      ['get', `${base}/{id}`],
      ['patch', `${base}/{id}`],
      ['delete', `${base}/{id}`],
      ['post', `${base}/{id}/images`],
      ['delete', `${base}/{id}/images/{imageId}`],
      ['patch', `${base}/{id}/images/order`],
      ['patch', `${base}/{id}/images/{imageId}`],
    ] as const;
    for (const [method, path] of operations) {
      const item = paths[path] as Record<string, { security?: unknown; tags?: string[] }>;
      expect({ method, path, found: Boolean(item?.[method]) }).toEqual({
        method,
        path,
        found: true,
      });
      expect(item[method]!.tags).toEqual(['Portfolio']);
      expect(item[method]!.security).toEqual([{ session: [] }]);
    }
    const schemas = buildOpenApiDocument().components?.schemas ?? {};
    for (const name of ['PortfolioProjectOwn', 'PortfolioProjectDetail', 'PortfolioImage']) {
      expect(schemas[name]).toBeDefined();
    }
  });
});

describe('Image review context (D-P6-26)', () => {
  const base = {
    file_id: '00000000-0000-4000-8000-000000000001',
    purpose: 'portfolio',
    moderation_status: 'pending',
    owner_user_id: '00000000-0000-4000-8000-000000000002',
    owner_name: 'Asha Rao',
    width: 800,
    height: 600,
    created_at: '2026-10-16T10:00:00.000Z',
  };
  it('carries the project id, title and status, or null for a profile image', () => {
    const project = {
      id: '00000000-0000-4000-8000-000000000003',
      title: 'Kitchen',
      status: 'draft',
    };
    expect(AdminReviewItem.parse({ ...base, project }).project).toEqual(project);
    expect(AdminReviewItem.parse({ ...base, purpose: 'cover', project: null }).project).toBeNull();
    expect(AdminReviewItem.safeParse(base).success).toBe(false);
    expect(
      AdminReviewItem.safeParse({ ...base, project: { ...project, status: 'removed' } }).success,
    ).toBe(false);
    expect(
      AdminReviewItem.safeParse({ ...base, project: { ...project, description: 'x' } }).success,
    ).toBe(false);
  });
});
