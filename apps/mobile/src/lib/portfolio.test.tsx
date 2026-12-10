import { act, renderHook, waitFor } from '@testing-library/react-native';
import {
  CannotPublishReason,
  PORTFOLIO_LIMITS,
  RoomType,
  type PortfolioImage,
  type PortfolioProjectDetail,
} from '@tatva/contracts';
import type * as ReactModule from 'react';
import type * as ApiModule from '@/lib/api';
import { ApiError, NetworkError } from '@/lib/api';
import {
  actionFailed,
  CANNOT_PUBLISH_COPY,
  CANNOT_PUBLISH_FIX,
  cannotPublishReasons,
  notUploadedTitle,
  onlyWaitingForPhotos,
  pickerDropped,
  PORTFOLIO_COPY,
  PORTFOLIO_HELP,
  portfolioApi,
  portfolioErrorCopy,
  portfolioFieldErrors,
  PROJECT_POLL_LIMIT_MS,
  PROJECT_POLL_MS,
  projectExtra,
  projectMeta,
  rateLimitCopy,
  rateLimitMinutes,
  RIGHTS_CONFIRMATION,
  ROOM_LABEL,
  useProject,
  useProjects,
} from '@/lib/portfolio';

let mockFocus: (() => void) | null = null;
jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void) => {
    mockFocus = cb;
    const { useEffect } = jest.requireActual<typeof ReactModule>('react');
    useEffect(() => cb(), [cb]);
  },
}));

type RequestOpts = {
  method?: string;
  body?: unknown;
  idempotencyKey?: string;
  screenId?: string;
};
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: {
      request: (
        path: string,
        opts?: RequestOpts & { schema: { parse: (v: unknown) => unknown } },
      ) => mockRequest(path, opts).then((v) => opts?.schema.parse(v)),
    },
  };
});

const PROJECT = '00000000-0000-4000-8000-0000000000a1';
const IMAGE = '00000000-0000-4000-8000-0000000000c1';
const FILE = '00000000-0000-4000-8000-0000000000f1';
const NOW = '2026-10-16T10:00:00.000Z';

const err = (code: string, details: Record<string, unknown> = {}, status = 422) =>
  new ApiError(code as ApiError['code'], status, 'req', details);

function image(stage: PortfolioImage['file_state']['stage'], n = 1): PortfolioImage {
  return {
    id: `00000000-0000-4000-8000-00000000c00${n}`,
    file_id: `00000000-0000-4000-8000-00000000f00${n}`,
    caption: null,
    crop: null,
    pair: null,
    sort_order: n,
    file_state: {
      scan_status: stage === 'checking' ? 'pending' : 'clean',
      moderation_status: stage === 'ready' ? 'approved' : 'pending',
      ready: stage === 'ready',
      stage,
    },
    hidden: false,
    is_cover: n === 1,
    thumb_url: null,
    display_url: null,
  };
}

function detail(images: PortfolioImage[] = []): PortfolioProjectDetail {
  return {
    id: PROJECT,
    title: 'Modular kitchen, Sector 56',
    description: null,
    category: { id: '00000000-0000-4000-8000-0000000000d1', name: 'Interior Designer' },
    category_held: true,
    services: [],
    room_type: 'kitchen',
    locality: null,
    year: 2026,
    ai_edited: false,
    rights_confirmed: false,
    status: 'draft',
    moderation_hidden: false,
    public: false,
    public_reason: 'draft',
    cover_image_id: null,
    images,
    publishable: false,
    unmet_reasons: ['IMAGES_NOT_READY'],
    first_published_at: null,
    published_at: null,
    created_at: NOW,
    updated_at: NOW,
  };
}

beforeEach(() => {
  mockRequest.mockReset();
  mockFocus = null;
});

describe('portfolio copy', () => {
  it('has the sheet line for every publish reason and where its Fix goes', () => {
    expect(Object.keys(CANNOT_PUBLISH_COPY).sort()).toEqual(
      [...CannotPublishReason.options].sort(),
    );
    expect(CANNOT_PUBLISH_COPY).toEqual({
      NO_IMAGE: 'Add at least one photo.',
      IMAGES_NOT_READY: 'Add at least one photo that has finished checking.',
      RIGHTS_NOT_CONFIRMED: 'Confirm you have the right to publish these photos.',
      TITLE_INVALID: 'Give the project a name of 3 to 80 characters.',
      MODERATION_HIDDEN: "Tatva hid this project. It can't be published again.",
    });
    expect(CANNOT_PUBLISH_FIX).toEqual({
      NO_IMAGE: 1,
      IMAGES_NOT_READY: 1,
      RIGHTS_NOT_CONFIRMED: 3,
      TITLE_INVALID: 3,
      MODERATION_HIDDEN: null,
    });
  });

  it('reads every reason of a refusal in display order, and only from CANNOT_PUBLISH', () => {
    const all = err('CANNOT_PUBLISH', {
      reasons: ['TITLE_INVALID', 'RIGHTS_NOT_CONFIRMED', 'IMAGES_NOT_READY'],
    });
    expect(cannotPublishReasons(all)).toEqual([
      'IMAGES_NOT_READY',
      'RIGHTS_NOT_CONFIRMED',
      'TITLE_INVALID',
    ]);
    expect(portfolioErrorCopy(all)).toBe("This project can't be published yet");
    expect(cannotPublishReasons(err('LIMIT_REACHED'))).toBeNull();
    expect(cannotPublishReasons(new Error('x'))).toBeNull();
    expect(portfolioErrorCopy(err('CANNOT_PUBLISH', { reasons: ['RIGHTS_NOT_CONFIRMED'] }))).toBe(
      'Confirm you have the right to publish these photos.',
    );
  });

  it('P-05 continues when the only reason is photos still being checked', () => {
    expect(onlyWaitingForPhotos(err('CANNOT_PUBLISH', { reasons: ['IMAGES_NOT_READY'] }))).toBe(
      true,
    );
    expect(
      onlyWaitingForPhotos(
        err('CANNOT_PUBLISH', { reasons: ['IMAGES_NOT_READY', 'RIGHTS_NOT_CONFIRMED'] }),
      ),
    ).toBe(false);
    expect(onlyWaitingForPhotos(err('CANNOT_PUBLISH', { reasons: ['NO_IMAGE'] }))).toBe(false);
    expect(onlyWaitingForPhotos(new NetworkError('r', false))).toBe(false);
  });

  it('says every SRS §13.8 error in the user words', () => {
    const cases: [ApiError, string][] = [
      [
        err('LIMIT_REACHED', {}, 409),
        'A project can have up to 20 photos. Remove one to add another.',
      ],
      [err('ORDER_MISMATCH', {}, 409), "We couldn't save the new order. Try again."],
      [err('PAIR_INVALID'), 'Pick two different photos from this project.'],
      [
        err('PROJECT_HELD', {}, 409),
        'This project is being reviewed by Tatva. You can still edit it or delete it.',
      ],
      [
        err('PUBLISHING_SUSPENDED', {}, 403),
        'Publishing is paused on your account. Contact support.',
      ],
      [
        err('FILE_NOT_READY', { rule: 'blocked' }),
        'This file could not be accepted. Choose a different photo.',
      ],
      [
        err('FILE_NOT_READY', { rule: 'removed' }),
        'This file could not be accepted. Choose a different photo.',
      ],
      [err('FILE_NOT_READY', { rule: 'not_completed' }), "We couldn't add this photo. Try again."],
      [
        err('CATEGORY_NOT_HELD'),
        'Choose a category. The earlier one is no longer on your profile.',
      ],
      [err('CATEGORY_INACTIVE'), 'One of your choices is no longer offered. Choose another.'],
      [err('SERVICE_NOT_IN_CATEGORY'), 'Your categories changed. Review your services.'],
      [err('NOT_FOUND', {}, 404), "This project isn't available. It may have been deleted."],
      [
        err('INVALID_STATE', { rule: 'already_attached' }, 409),
        'That photo is already in this project.',
      ],
      [
        err('INVALID_STATE', { rule: 'attached_elsewhere' }, 409),
        'That photo is in another project. Choose a different photo.',
      ],
      [
        err('INVALID_STATE', { rule: 'removed_by_tatva' }, 409),
        "Tatva hid this project. It can't be published again.",
      ],
      [err('INVALID_STATE', {}, 409), 'This project changed. Reload it and try again.'],
      [
        err('FILE_IN_USE', { used_as: 'portfolio' }, 409),
        'This photo is used in a portfolio project. Remove it there first.',
      ],
      [err('VALIDATION_FAILED', {}, 400), 'Check the highlighted fields.'],
      [
        err('RATE_LIMITED', { retry_after_s: 1_440 }, 429),
        "You've uploaded many photos in the last hour. You can add more in 24 minutes.",
      ],
      [err('IDEMPOTENCY_IN_PROGRESS', {}, 409), 'Still saving. Try again in a moment.'],
      [err('ROLE_REQUIRED', {}, 403), 'Switch to your professional role to do this.'],
      [
        err('INTERNAL_ERROR', {}, 500),
        'We could not complete this. Try again. (Code: INTERNAL_ERROR)',
      ],
    ];
    for (const [e, text] of cases) expect([e.code, portfolioErrorCopy(e)]).toEqual([e.code, text]);
    expect(portfolioErrorCopy(new NetworkError('r', false))).toBe(
      'You are offline. Check your connection and try again.',
    );
  });

  it('puts field errors under the field they belong to', () => {
    const validation = err(
      'VALIDATION_FAILED',
      {
        fields: [
          { path: 'title', rule: 'too_small' },
          { path: 'description', rule: 'too_big' },
          { path: 'year', rule: 'future_year' },
          { path: 'locality_id', rule: 'inactive' },
          { path: 'caption', rule: 'too_big' },
          { path: 'crop.w', rule: 'crop_out_of_bounds' },
          { path: 'other', rule: 'x' },
        ],
      },
      400,
    );
    expect(portfolioFieldErrors(validation)).toEqual({
      title: 'Give the project a name of 3 to 80 characters.',
      description: 'Use 600 characters or fewer.',
      year: 'Choose a year from 1980 to this year.',
      locality_id: 'Choose a locality from the list.',
      caption: 'Use 300 characters or fewer.',
      crop: "We couldn't save the crop. Try again.",
      other: 'Check this field.',
    });
    expect(portfolioFieldErrors(err('CATEGORY_NOT_HELD'))).toEqual({
      category_id: 'Choose a category. The earlier one is no longer on your profile.',
    });
    expect(portfolioFieldErrors(err('SERVICE_NOT_IN_CATEGORY'))).toEqual({
      service_ids: 'Your categories changed. Review your services.',
    });
    expect(portfolioFieldErrors(new Error('x'))).toEqual({});
  });

  it('rate limit minutes come from the server and read naturally', () => {
    expect(rateLimitMinutes(err('RATE_LIMITED', { retry_after_s: 30 }, 429))).toBe(1);
    expect(rateLimitMinutes(err('RATE_LIMITED', { retry_after_s: 1_421 }, 429))).toBe(24);
    expect(rateLimitMinutes(err('LIMIT_REACHED'))).toBeNull();
    expect(rateLimitCopy(1).message).toBe('You can add more in 1 minute.');
    expect(rateLimitCopy(24)).toEqual({
      title: "You've uploaded many photos in the last hour.",
      message: 'You can add more in 24 minutes.',
      line: "You've uploaded many photos in the last hour. You can add more in 24 minutes.",
    });
  });

  it('fixed lines are the sheet words', () => {
    expect(PORTFOLIO_COPY.offlineUpload).toBe('Connect to the internet to upload.');
    expect(PORTFOLIO_COPY.limitOnboarding).toBe('A project can have up to 20 photos.');
    expect(PORTFOLIO_COPY.waitingForReview).toBe(
      'New photos appear on your profile after they are checked.',
    );
    expect(RIGHTS_CONFIRMATION).toBe(
      'I have the right to publish these photos, and anyone shown in them agreed.',
    );
    expect(notUploadedTitle(1)).toBe("One photo didn't upload");
    expect(notUploadedTitle(2)).toBe("2 photos didn't upload");
    expect(pickerDropped(6)).toBe('A project can have up to 20 photos. 6 were added.');
    expect(actionFailed('Modular kitchen, Sector 56')).toBe(
      "We couldn't update 'Modular kitchen, Sector 56'. Try again.",
    );
  });

  it('card meta and the extra caption', () => {
    expect(Object.keys(ROOM_LABEL).sort()).toEqual([...RoomType.options].sort());
    expect(
      projectMeta({
        room_type: 'kitchen',
        locality: { id: IMAGE, name: 'Sector 56' },
        year: 2026,
      }),
    ).toBe('Kitchen · Sector 56 · 2026');
    expect(
      projectMeta({ room_type: null, locality: { id: IMAGE, name: 'DLF Phase 3' }, year: 2026 }),
    ).toBe('DLF Phase 3 · 2026');
    expect(projectMeta({ room_type: null, locality: null, year: null })).toBe('');
    expect(projectExtra({ held_image_count: 0, checking_image_count: 0 })).toBeNull();
    expect(projectExtra({ held_image_count: 1, checking_image_count: 0 })).toBe(
      '1 photo held for review',
    );
    expect(projectExtra({ held_image_count: 2, checking_image_count: 0 })).toBe(
      '2 photos held for review',
    );
    expect(projectExtra({ held_image_count: 0, checking_image_count: 3 })).toBe('3 being checked');
    expect(projectExtra({ held_image_count: 1, checking_image_count: 3 })).toBe(
      '1 photo held for review · 3 being checked',
    );
  });
});

describe('portfolio API wrappers', () => {
  const base = '/professionals/me/portfolio-projects';

  it('create sends the Idempotency-Key and the screen id and validates the body', async () => {
    mockRequest.mockResolvedValue(detail());
    const p = await portfolioApi.create({ title: 'Kitchen, Sector 56' }, 'key-1', 'P-05');
    expect(p.id).toBe(PROJECT);
    expect(mockRequest).toHaveBeenCalledWith(
      base,
      expect.objectContaining({
        method: 'POST',
        body: { title: 'Kitchen, Sector 56' },
        idempotencyKey: 'key-1',
        screenId: 'P-05',
      }),
    );
    await expect(portfolioApi.create({ title: 'Mk' }, 'key-2')).rejects.toThrow();
    expect(mockRequest).toHaveBeenCalledTimes(1);
  });

  it('reaches every route with the right method, path and body', async () => {
    mockRequest.mockResolvedValueOnce({ data: [] });
    expect(await portfolioApi.list()).toEqual([]);
    mockRequest.mockResolvedValueOnce(detail());
    await portfolioApi.get(PROJECT);
    mockRequest.mockResolvedValueOnce(detail());
    await portfolioApi.update(PROJECT, { status: 'published' });
    mockRequest.mockResolvedValueOnce(undefined);
    await portfolioApi.remove(PROJECT);
    mockRequest.mockResolvedValueOnce(image('checking'));
    await portfolioApi.addImage(PROJECT, { file_id: FILE }, 'attach-1');
    mockRequest.mockResolvedValueOnce({ images: [image('ready')] });
    expect(await portfolioApi.updateImage(PROJECT, IMAGE, { caption: 'Island' })).toHaveLength(1);
    mockRequest.mockResolvedValueOnce(undefined);
    await portfolioApi.orderImages(PROJECT, [IMAGE]);
    mockRequest.mockResolvedValueOnce(undefined);
    await portfolioApi.removeImage(PROJECT, IMAGE, 'hidden');
    mockRequest.mockResolvedValueOnce(undefined);
    await portfolioApi.removeImage(PROJECT, IMAGE);
    expect(mockRequest.mock.calls.map(([p, o]) => [o?.method ?? 'GET', p, o?.body])).toEqual([
      ['GET', base, undefined],
      ['GET', `${base}/${PROJECT}`, undefined],
      ['PATCH', `${base}/${PROJECT}`, { status: 'published' }],
      ['DELETE', `${base}/${PROJECT}`, undefined],
      ['POST', `${base}/${PROJECT}/images`, { file_id: FILE }],
      ['PATCH', `${base}/${PROJECT}/images/${IMAGE}`, { caption: 'Island' }],
      ['PATCH', `${base}/${PROJECT}/images/order`, { image_ids: [IMAGE] }],
      ['DELETE', `${base}/${PROJECT}/images/${IMAGE}?then_status=hidden`, undefined],
      ['DELETE', `${base}/${PROJECT}/images/${IMAGE}`, undefined],
    ]);
    expect(mockRequest.mock.calls[4]![1]?.idempotencyKey).toBe('attach-1');
  });

  it('refuses an answer that does not match the contract', async () => {
    mockRequest.mockResolvedValueOnce({ id: PROJECT });
    await expect(portfolioApi.get(PROJECT)).rejects.toThrow();
  });
});

describe('useProjects and useProject', () => {
  it('lists projects and keeps them for offline reading', async () => {
    mockRequest.mockResolvedValueOnce({ data: [] });
    const { result } = renderHook(() => useProjects());
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.projects).toEqual([]));
    mockRequest.mockRejectedValueOnce(new NetworkError('r', false));
    act(() => result.current.refresh());
    await waitFor(() =>
      expect(result.current.error).toBe('You are offline. Check your connection and try again.'),
    );
    expect(result.current.projects).toEqual([]);
  });

  it('a project of someone else or a deleted one is "not available"', async () => {
    mockRequest.mockRejectedValueOnce(new ApiError('NOT_FOUND', 404, 'r'));
    const { result } = renderHook(() => useProject(PROJECT));
    await waitFor(() => expect(result.current.notFound).toBe(true));
    expect(result.current.error).toBe("This project isn't available. It may have been deleted.");
  });

  it('no project yet (P-05 before the draft): nothing is read', () => {
    const { result } = renderHook(() => useProject(null));
    expect(result.current.project).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(mockRequest).not.toHaveBeenCalled();
  });

  describe('polling', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    const reads = () => mockRequest.mock.calls.length;

    it('polls the whole project every 3 s while a photo is checking, and stops after 90 s', async () => {
      mockRequest.mockResolvedValue(detail([image('checking'), image('checking', 2)]));
      const { result, unmount } = renderHook(() => useProject(PROJECT));
      await act(async () => {
        await Promise.resolve();
      });
      expect(result.current.project?.images).toHaveLength(2);
      expect(reads()).toBe(1);
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS);
        await Promise.resolve();
      });
      expect(reads()).toBe(2);
      for (let i = 0; i < 40; i += 1) {
        await act(async () => {
          jest.advanceTimersByTime(PROJECT_POLL_MS);
          await Promise.resolve();
        });
      }
      const atLimit = reads();
      expect(atLimit).toBeLessThanOrEqual(PROJECT_POLL_LIMIT_MS / PROJECT_POLL_MS + 1);
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS * 5);
        await Promise.resolve();
      });
      expect(reads()).toBe(atLimit);

      // Focus starts a new window.
      await act(async () => {
        mockFocus?.();
        await Promise.resolve();
      });
      expect(reads()).toBe(atLimit + 1);
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS);
        await Promise.resolve();
      });
      expect(reads()).toBe(atLimit + 2);
      unmount();
    });

    it('never polls for photos waiting for staff review', async () => {
      mockRequest.mockResolvedValue(detail([image('waiting_for_review'), image('ready', 2)]));
      renderHook(() => useProject(PROJECT));
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS * 10);
        await Promise.resolve();
      });
      expect(reads()).toBe(1);
    });

    it('stops once the last checking photo has been checked; a new attach restarts it', async () => {
      mockRequest
        .mockResolvedValueOnce(detail([image('checking')]))
        .mockResolvedValue(detail([image('waiting_for_review')]));
      const { result } = renderHook(() => useProject(PROJECT));
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS);
        await Promise.resolve();
      });
      expect(reads()).toBe(2);
      expect(result.current.project?.images[0]!.file_state.stage).toBe('waiting_for_review');
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS * 5);
        await Promise.resolve();
      });
      expect(reads()).toBe(2);

      act(() => result.current.mergeImage(image('checking', 2)));
      expect(result.current.project?.images.map((i) => i.sort_order)).toEqual([1, 2]);
      await act(async () => {
        jest.advanceTimersByTime(PROJECT_POLL_MS);
        await Promise.resolve();
      });
      expect(reads()).toBe(3);
      act(() => result.current.dropImage(image('waiting_for_review').id));
      expect(result.current.project?.images).toHaveLength(0);
    });
  });
});

describe('MVP-T27: portfolio upload help', () => {
  it('restates the limits the app enforces, from the shared contract', () => {
    const help = PORTFOLIO_HELP;
    expect(help.tips).toContain(
      `A project can have up to ${PORTFOLIO_LIMITS.images_per_project_max} photos. Choose your best.`,
    );
    expect(help.tips).toContain('Location data is removed from every photo.');
    expect(help.tips.length).toBeLessThanOrEqual(8);
    // No promise the app cannot keep: no prices, no verification badge, no bare "AI".
    for (const tip of help.tips) {
      expect(tip).not.toMatch(/\bAI\b|verified|price|₹|Rs/);
      expect(tip).not.toMatch(/—/);
    }
  });
});
