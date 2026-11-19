import {
  ExecutionApprovalState,
  PlanReviewDetail,
  PlanReviewList,
  PlanReviewOwnerDetail,
  PlanReviewSummary,
  PlanValidationReport,
  ReviewCandidateList,
  SiteVisitList,
  type CreatePlanReview,
  type ReviewScope,
} from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';

/**
 * BF-141: the browser side of professional review, the check report, site visits and approval.
 * Every call goes to the member's own session (`memberFetch`, cookie plus CSRF); nothing here
 * decides who may review: the server reads that from the stored professional record.
 */
type Fetcher = typeof fetch;

export const reportOf = (planId: string, version?: number, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/report${version ? `?version=${version}` : ''}`,
    PlanValidationReport,
    {},
    fetcher,
  );

export const reviewCandidates = (planId: string, fetcher?: Fetcher) =>
  memberFetch(`/plans/${planId}/review-candidates`, ReviewCandidateList, {}, fetcher);

export const reviewList = (planId: string, fetcher?: Fetcher) =>
  memberFetch(`/plans/${planId}/reviews`, PlanReviewList, {}, fetcher);

export const reviewForOwner = (planId: string, reviewId: string, fetcher?: Fetcher) =>
  memberFetch(`/plans/${planId}/reviews/${reviewId}`, PlanReviewOwnerDetail, {}, fetcher);

export const askForReview = (planId: string, body: CreatePlanReview, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/reviews`,
    PlanReviewSummary,
    { method: 'POST', body, headers: { 'Idempotency-Key': crypto.randomUUID() } },
    fetcher,
  );

export const withdrawReview = (planId: string, reviewId: string, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/reviews/${reviewId}/withdraw`,
    PlanReviewSummary,
    { method: 'POST', body: {} },
    fetcher,
  );

export const reviewerDetail = (reviewId: string, fetcher?: Fetcher) =>
  memberFetch(`/plan-reviews/${reviewId}`, PlanReviewDetail, {}, fetcher);

export const siteVisits = (planId: string, fetcher?: Fetcher) =>
  memberFetch(`/plans/${planId}/site-visits`, SiteVisitList, {}, fetcher);

export const approvalState = (planId: string, fetcher?: Fetcher) =>
  memberFetch(`/plans/${planId}/execution-approval`, ExecutionApprovalState, {}, fetcher);

export const approveAsOwner = (planId: string, version: number, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/execution-approval/approve`,
    ExecutionApprovalState,
    { method: 'POST', body: { version, confirm: true } },
    fetcher,
  );

export const withdrawAsOwner = (planId: string, version: number, fetcher?: Fetcher) =>
  memberFetch(
    `/plans/${planId}/execution-approval/withdraw`,
    ExecutionApprovalState,
    { method: 'POST', body: { version } },
    fetcher,
  );

/** The scope a beginner's request asks for by default (D-BF-1413). */
export const DEFAULT_SCOPE: ReviewScope[] = ['layout', 'room_sizes', 'light_air'];

export const SCOPE_WORDS: Record<ReviewScope, string> = {
  layout: 'Layout and walls',
  room_sizes: 'Room sizes and doors',
  light_air: 'Light and air',
  circulation: 'Passages',
  accessibility: 'Step-free living',
  stairs: 'Stairs and floors',
  furniture: 'Furniture and walking space',
};
