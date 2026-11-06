import { describe, expect, it } from 'vitest';
import {
  COMMUNITY_SCREENS,
  CommunityStatus,
  ContentChannel,
  CreditState,
  BoardDetails,
  CanvasFeedList,
  CLIENT_EVENT_PROPS,
  ERROR_STATUS,
  HideResult,
  IdeasQuery,
  Interests,
  PutInterests,
  UpdateBoard,
  AddBoardItem,
  InterestAxis,
  InterestSource,
  LibraryAssetStatus,
  LibraryStatus,
  MemberHandle,
  ScreenId,
  StudioCommentStatus,
  StudioContentLabel,
  StudioLikeTarget,
  StudioPostKind,
  StudioPostStatus,
  StudioVisibility,
} from './index';
import { buildOpenApiDocument } from './openapi/document';

describe('community Phase 1 enums (COMMUNITY_DATABASE_SCHEMA.md section 2)', () => {
  it.each([
    [
      StudioPostKind,
      [
        'photo',
        'project',
        'before_after',
        'moodboard',
        'concept',
        'discussion',
        'poll',
        'ai_concept',
      ],
    ],
    [StudioPostStatus, ['draft', 'pending_review', 'published', 'hidden', 'removed']],
    [StudioVisibility, ['public', 'followers', 'private']],
    [CreditState, ['none', 'pending', 'accepted', 'declined']],
    [StudioLikeTarget, ['design', 'post', 'comment']],
    [StudioCommentStatus, ['published', 'hidden', 'removed']],
    [InterestAxis, ['room', 'style', 'material', 'colour_family', 'category', 'maker']],
    [InterestSource, ['chosen', 'save', 'like', 'follow', 'search']],
    [
      ContentChannel,
      [
        'licensed_provider',
        'professional',
        'manufacturer',
        'member',
        'ai_generated',
        'creator_direct',
        'tatva_editorial',
      ],
    ],
    [
      StudioContentLabel,
      [
        'sample',
        'ai_concept',
        'licensed_from',
        'photo_by',
        'product_photo',
        'tatva_editorial',
        'concept_by',
      ],
    ],
  ])('%# holds exactly the specified values, in order, and refuses others', (schema, values) => {
    expect(schema.options).toEqual(values);
    for (const v of values) expect(schema.parse(v)).toBe(v);
    expect(schema.safeParse('something_else').success).toBe(false);
  });

  it('keeps the thirteen library statuses in the founder order', () => {
    expect(LibraryAssetStatus.options).toHaveLength(13);
    expect(LibraryAssetStatus.options[0]).toBe('research_reference');
    expect(LibraryAssetStatus.options.at(-1)).toBe('removed');
    expect(LibraryAssetStatus.options.indexOf('published')).toBe(8);
  });
});

describe('status shapes (D-TC-31)', () => {
  it('CommunityStatus is three booleans and nothing else', () => {
    expect(CommunityStatus.parse({ enabled: false, foryou: false, web: false })).toEqual({
      enabled: false,
      foryou: false,
      web: false,
    });
    expect(CommunityStatus.safeParse({ enabled: true, foryou: false }).success).toBe(false);
    expect(
      CommunityStatus.safeParse({ enabled: true, foryou: false, web: false, x: 1 }).success,
    ).toBe(false);
  });

  it('LibraryStatus is three booleans and nothing else', () => {
    expect(
      LibraryStatus.parse({ licensed_content: false, studio: true, community: false }).studio,
    ).toBe(true);
    expect(
      LibraryStatus.safeParse({ licensed_content: 'no', studio: true, community: false }).success,
    ).toBe(false);
  });
});

describe('member handle (D-TC-35)', () => {
  it.each(['priya', 'kavya-rao', 'priya_m2', 'abc', 'a12345b', 'studio-by-anil-2'])(
    'accepts %s',
    (h) => {
      expect(MemberHandle.safeParse(h).success).toBe(true);
    },
  );
  it.each([
    'ab',
    'Priya',
    '1priya',
    'priya.mehta',
    'priya-',
    'priya_',
    'pri--ya',
    'pri-_ya',
    '-priya',
    'priya mehta',
    'priya@home',
    'p9876543210',
    'a'.repeat(31),
  ])('refuses %s', (h) => {
    expect(MemberHandle.safeParse(h).success).toBe(false);
  });
});

describe('community error codes (COMMUNITY_API_SPECIFICATION.md section 1)', () => {
  it('fixes the eleven statuses', () => {
    expect({
      COMMUNITY_DISABLED: ERROR_STATUS.COMMUNITY_DISABLED,
      STUDIO_POST_NOT_FOUND: ERROR_STATUS.STUDIO_POST_NOT_FOUND,
      STUDIO_COMMENT_NOT_FOUND: ERROR_STATUS.STUDIO_COMMENT_NOT_FOUND,
      MEMBER_PROFILE_NOT_FOUND: ERROR_STATUS.MEMBER_PROFILE_NOT_FOUND,
      HANDLE_TAKEN: ERROR_STATUS.HANDLE_TAKEN,
      POST_NOT_EDITABLE: ERROR_STATUS.POST_NOT_EDITABLE,
      POST_LIMIT_REACHED: ERROR_STATUS.POST_LIMIT_REACHED,
      CREDIT_NOT_PENDING: ERROR_STATUS.CREDIT_NOT_PENDING,
      LIBRARY_ASSET_NOT_FOUND: ERROR_STATUS.LIBRARY_ASSET_NOT_FOUND,
      LICENCE_EXPIRED: ERROR_STATUS.LICENCE_EXPIRED,
      BLOCKED_TEXT: ERROR_STATUS.BLOCKED_TEXT,
    }).toEqual({
      COMMUNITY_DISABLED: 404,
      STUDIO_POST_NOT_FOUND: 404,
      STUDIO_COMMENT_NOT_FOUND: 404,
      MEMBER_PROFILE_NOT_FOUND: 404,
      HANDLE_TAKEN: 409,
      POST_NOT_EDITABLE: 409,
      POST_LIMIT_REACHED: 429,
      CREDIT_NOT_PENDING: 409,
      LIBRARY_ASSET_NOT_FOUND: 404,
      LICENCE_EXPIRED: 409,
      BLOCKED_TEXT: 422,
    });
  });
});

describe('community screen ids', () => {
  it('are valid screen ids and never use Track B DS ids', () => {
    for (const id of Object.keys(COMMUNITY_SCREENS)) {
      expect(ScreenId.safeParse(id).success, id).toBe(true);
      expect(id.startsWith('DS-')).toBe(false);
    }
    expect(Object.keys(COMMUNITY_SCREENS)).toHaveLength(16);
    expect(COMMUNITY_SCREENS['ST-05']).toBe('Interests');
    expect(COMMUNITY_SCREENS['ST-04']).toBe('Category page');
  });
});

describe('OpenAPI (community Phase 1)', () => {
  it('documents both status routes', () => {
    const paths = buildOpenApiDocument().paths ?? {};
    expect(paths['/community/status']?.get?.operationId).toBe('getCommunityStatus');
    expect(paths['/admin/studio/library/status']?.get?.operationId).toBe('adminGetLibraryStatus');
  });
});

describe('member controls (TC-6a, D-TC-91 to D-TC-97)', () => {
  const uuid = '7d3c1d2e-3f4a-4b5c-8d6e-9f0a1b2c3d4e';

  it('answers hide state only', () => {
    expect(HideResult.parse({ hidden: true })).toEqual({ hidden: true });
    expect(HideResult.safeParse({ hidden: true, item_id: uuid }).success).toBe(false);
  });

  it('keeps rooms and styles at 3 on read and caps the put lists at 20', () => {
    const base = {
      room_types: ['kitchen'],
      style_ids: [uuid],
      material_ids: [uuid],
      colour_family_ids: [],
      limits: { rooms: 3, styles: 3, materials: 5, colour_families: 5 },
      options: { materials: [{ id: uuid, slug: 'oak', name: 'Oak' }], colour_families: [] },
    };
    expect(Interests.safeParse(base).success).toBe(true);
    expect(
      Interests.safeParse({ ...base, room_types: ['kitchen', 'bedroom', 'bathroom', 'balcony'] })
        .success,
    ).toBe(false);
    expect(
      PutInterests.safeParse({
        room_types: [],
        style_ids: [],
        material_ids: Array(21).fill(uuid),
        colour_family_ids: [],
      }).success,
    ).toBe(false);
    expect(ERROR_STATUS.INTERESTS_TOO_MANY).toBe(422);
    expect(ERROR_STATUS.INTERESTS_UNKNOWN).toBe(422);
  });

  it('accepts prefs=2 and keeps meta.interests optional for installed builds', () => {
    expect(IdeasQuery.safeParse({ prefs: '2' }).success).toBe(true);
    const page = {
      data: [],
      next_cursor: null,
      meta: { thin_supply: false, styles_active: true, scope: null, widened: false },
    };
    expect(CanvasFeedList.safeParse(page).success).toBe(true);
    expect(
      CanvasFeedList.safeParse({
        ...page,
        meta: { ...page.meta, interests: { material_ids: [uuid], colour_family_ids: [] } },
      }).success,
    ).toBe(true);
  });

  it('adds the board description on a new shape and refuses post items as reserved', () => {
    expect(UpdateBoard.parse({ description: '  Warm oak  ' })).toEqual({ description: 'Warm oak' });
    expect(UpdateBoard.safeParse({ description: 'a'.repeat(281) }).success).toBe(false);
    expect(BoardDetails.safeParse({ board_id: uuid, description: null }).success).toBe(true);
    expect(AddBoardItem.safeParse({ kind: 'post', post_id: uuid }).success).toBe(true);
  });

  it('carries ids, enums and counts only in the new events', () => {
    expect(
      CLIENT_EVENT_PROPS.studio_hidden_item.safeParse({
        item_kind: 'design',
        item_id: uuid,
        from: 'canvas',
      }).success,
    ).toBe(true);
    expect(
      CLIENT_EVENT_PROPS.interests_saved.safeParse({
        room_count: 1,
        style_count: 0,
        material_count: 2,
        colour_family_count: 5,
      }).success,
    ).toBe(true);
    expect(
      CLIENT_EVENT_PROPS.interests_saved.safeParse({
        room_count: 1,
        style_count: 0,
        material_count: 2,
        colour_family_count: 5,
        names: 'oak',
      }).success,
    ).toBe(false);
  });

  it('documents the new routes', () => {
    const paths = buildOpenApiDocument().paths ?? {};
    expect(paths['/studio/designs/{id}/hide']?.post?.operationId).toBe('hideDesign');
    expect(paths['/studio/designs/{id}/hide']?.delete?.operationId).toBe('unhideDesign');
    expect(paths['/ideas/{id}/hide']?.post?.operationId).toBe('hideIdea');
    expect(paths['/me/interests']?.put?.operationId).toBe('putInterests');
    expect(paths['/boards/{id}/details']?.get?.operationId).toBe('getBoardDetails');
    expect(
      paths['/shared-boards/by-conversation/{conversationId}/{boardId}/details']?.get?.operationId,
    ).toBe('getSharedBoardDetails');
  });
});
