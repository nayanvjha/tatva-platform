import { describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import { z } from './zod';
import {
  CLIENT_EVENT_NAMES,
  CLIENT_EVENT_PROPS,
  EVENT_SCHEMA_VERSION,
  SERVER_EVENT_ACTOR,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_NAMES,
  SERVER_EVENT_PROPS,
  SERVER_EVENTS_NEVER_FORWARDED,
} from './events';

/** Every event row in 13 §2.3, in its order (13 says 65; the test counts them). */
const SPEC_13 = [
  'signup_started',
  'otp_requested',
  'otp_verified',
  'otp_failed',
  'signup_completed',
  'login_completed',
  'logout',
  'consent_recorded',
  'role_selected',
  'role_switched',
  'deletion_requested',
  'deletion_cancelled',
  'data_export_requested',
  'notification_pref_changed',
  'push_permission_prompted',
  'push_permission_result',
  'ho_onboarding_step_completed',
  'ho_onboarding_completed',
  'pro_onboarding_step_completed',
  'profile_completed',
  'pro_profile_edited',
  'portfolio_created',
  'portfolio_image_added',
  'portfolio_published',
  'portfolio_hidden',
  'portfolio_deleted',
  'portfolio_reordered',
  'verification_submitted',
  'verification_decided',
  'professional_verified',
  'category_opened',
  'search_performed',
  'filter_applied',
  'search_no_results',
  'profile_viewed',
  'verification_facts_opened',
  'portfolio_project_viewed',
  'pro_saved',
  'pro_unsaved',
  'enquiry_created',
  'conversation_opened',
  'message_sent',
  'enquiry_declined',
  'consultation_requested',
  'consultation_responded',
  'consultation_cancelled',
  'consultation_expired',
  'consultation_join_clicked',
  'consultation_completed',
  'block_created',
  'block_removed',
  'report_created',
  'report_decided',
  'notification_sent',
  'notification_opened',
  'pro_followed',
  'pro_unfollowed',
  'updates_viewed',
  'admin_login',
  'user_suspended',
  'user_reinstated',
  'category_published',
  'data_request_resolved',
  'lead_submitted',
  'error_shown',
] as const;

/** Cut in the native plan (MVP-D-119, roadmap P15): never registered (D-P15-04, D-P15-10). */
const CUT = new Set([
  'consultation_requested',
  'consultation_responded',
  'consultation_cancelled',
  'consultation_expired',
  'consultation_join_clicked',
  'consultation_completed',
  'pro_followed',
  'pro_unfollowed',
  'updates_viewed',
  'portfolio_reordered',
  'category_published',
]);
/** SHOULD items the plan skips (13 lines 259, 299, 300), and D-P15-05 (no H-05 route). */
const NOT_BUILT = new Set([
  'data_export_requested',
  'pro_saved',
  'pro_unsaved',
  'ho_onboarding_completed',
]);
/** Recorded additions beyond 13: MVP-D-040 screen views, MB-7 Canvas, Ideas and Boards, A2 Ideas (D-A2-04), A3 Boards (D-A3-19), A4 canvas and export (D-A4-19, D-A4-31), Design Studio Phase 1. */
const ADDITIONS = new Set([
  'screen_viewed',
  'canvas_feed_viewed',
  'idea_opened',
  'idea_saved',
  'ideas_search_submitted',
  'board_opened',
  'prefs_set',
  'prefs_cleared',
  'board_created',
  'board_item_added',
  'board_shared',
  'shared_board_opened',
  'board_share_revoked',
  'board_item_removed',
  'idea_impression',
  'ideas_search_results',
  'ideas_filter_applied',
  'ideas_end_reached',
  'board_canvas_opened',
  'board_presented',
  'board_canvas_saved',
  'board_export_requested',
  'board_export_delivered',
  // Design Studio Phase 1 (28-DESIGN-STUDIO doc 09 section 2).
  'studio_opened',
  'studio_design_opened',
  'studio_filter_applied',
  'studio_feed_served',
  // Track C Part 2 (TC2.3, TC2.5).
  'studio_search_results',
  'studio_search_submitted',
  // Design Studio community, Phase 1 skeleton (COMMUNITY_API_SPECIFICATION.md section 12).
  'studio_feed_viewed',
  'studio_post_opened',
  'studio_post_created',
  'studio_post_published',
  'studio_like_toggled',
  'studio_comment_posted',
  'studio_follow_toggled',
  'studio_shared',
  'studio_hidden_item',
  'studio_profile_viewed',
  'studio_foryou_opted_in',
  'studio_post_moderated',
  'library_asset_transitioned',
  'studio_notification_batched',
  // Track C Part 4 (TC-4b, D-TC-66, D-TC-71).
  'search_chips_used',
  'studio_suggest_used',
  'studio_popular_used',
  'studio_related_used',
  'studio_people_opened',
  'studio_category_opened',
  'studio_facet_applied',
  // Track C Part 5 (TC-5b, D-TC-85).
  'studio_carousel_swiped',
  // Track C Part 6a (TC-6a, D-TC-97).
  'studio_hidden_undo',
  'interests_saved',
  // Track C Part 15 (TC-15, D-TC-124, D-TC-126).
  'board_item_noted',
  'studio_real_projects_toggled',
  // Project record, Track A PR-1 (D-PR1-04 to D-PR1-22).
  'project_created',
  'estimate_sent',
  'estimate_accepted',
  'estimate_declined',
  // Scenario 2 W4.04 agreed milestones.
  'milestone_submitted',
  'milestone_confirmed',
  'milestone_date_moved',
  'issue_raised',
  'issue_fixed',
  'issue_accepted',
  'issue_reopened',
  // Scenario 2 W4.02 structured handover.
  'handover_requested',
  'handover_withdrawn',
  'project_export_requested',
  // Scenario 2 W4.03 controlled job closure.
  'project_closed',
  'estimate_change_sent',
  'project_cancelled',
  // Design Studio DS-063 drawing sheets (D-DS-256).
  'plan_sheets_requested',
  'plan_sheets_delivered',
  // BF-140 sharing, comments and sending a plan (DS-059 to DS-061).
  'plan_share_link_created',
  'plan_share_link_revoked',
  'plan_member_invited',
  'plan_comment_created',
  'plan_sent_to_professional',
  // Beginner-first BF-141 review, site visit and approval (DS-054, DS-055).
  'plan_review_requested',
  'plan_review_submitted',
  'plan_site_visit_recorded',
  'plan_execution_approved',
  // Beginner-first BF-160 architect pack (D-BF-1606).
  'plan_pack_downloaded',
  // Beginner-first BF-151 phone app plan viewer (D-BF-1515).
  'plan_app_viewer_opened',
  'plan_app_question_asked',
  // Track G G-03 front door: web navigation and share links.
  'site_nav_clicked',
  'share_link_opened',
  'site_section_viewed',
  'site_cta_clicked',
  'site_toggle_used',
  'site_compare_dragged',
  'collection_viewed',
  'design_viewed',
  'design_saved',
  'collection_filter_applied',
  'share_link_copied',
  'project_asset_added',
  'project_member_invited',
  'credits_charged',
  'credits_refunded',
  'credits_granted',
  'studio_mask_edit_started',
  'canvas_import_used',
  'canvas_present_started',
  'studio_sent_to_canvas',
  'canvas_exported',
  'canvas_comment_added',
  'canvas_shared',
]);

const registered = [...CLIENT_EVENT_NAMES, ...SERVER_EVENT_NAMES] as string[];
const schemaOf = (name: string): ZodType =>
  (CLIENT_EVENT_PROPS as Record<string, ZodType>)[name] ??
  (SERVER_EVENT_PROPS as Record<string, ZodType>)[name]!;
/** The props of an event as name and schema pairs (every event is a strict z.object). */
const propsOf = (name: string) =>
  Object.entries((schemaOf(name) as unknown as { shape: Record<string, ZodType> }).shape);

describe('the registry against 13 §2.3 (ANALYTICS-001, P15 7.8 T02)', () => {
  it('reads all 65 rows of 13 §2.3', () => {
    expect(SPEC_13).toHaveLength(65);
    expect(new Set(SPEC_13).size).toBe(65);
  });

  it('registers every in-scope event and nothing cut or unexplained', () => {
    const inScope = SPEC_13.filter((n) => !CUT.has(n) && !NOT_BUILT.has(n));
    expect(inScope.filter((n) => !registered.includes(n))).toEqual([]);
    expect(registered.filter((n) => CUT.has(n) || NOT_BUILT.has(n))).toEqual([]);
    expect(
      registered.filter((n) => !(SPEC_13 as readonly string[]).includes(n) && !ADDITIONS.has(n)),
    ).toEqual([]);
  });

  it('keeps names unique across client and server (13 §1.4: one source per event)', () => {
    expect(new Set(registered).size).toBe(registered.length);
  });

  it('gives every event a schema version, and every server event an entity and an actor', () => {
    for (const n of registered) {
      expect(
        EVENT_SCHEMA_VERSION[n as keyof typeof EVENT_SCHEMA_VERSION],
        n,
      ).toBeGreaterThanOrEqual(1);
    }
    for (const n of SERVER_EVENT_NAMES) {
      expect(n in SERVER_EVENT_ENTITY, n).toBe(true);
      expect(SERVER_EVENT_ACTOR[n], n).toBeDefined();
    }
  });

  it('never forwards a staff event (ANALYTICS-008)', () => {
    const staff = SERVER_EVENT_NAMES.filter((n) => SERVER_EVENT_ACTOR[n] === 'staff');
    expect(staff.length).toBeGreaterThan(0);
    for (const n of staff) expect(SERVER_EVENTS_NEVER_FORWARDED.has(n), n).toBe(true);
  });
});

/** ANALYTICS-004, SEC order 14: what a careless prop would let through. */
const PLANTED = {
  mobile: '9876543210',
  e164: '+919876543210',
  email: 'priya.mehta@example.com',
  url: 'https://example.com/profile/priya',
  free: 'I live at 14 Golf Course Road and my number is in my bio. '.repeat(4).slice(0, 200),
};
const PERSONAL_NAME =
  /(^|_)(name|phone|email|address|note|message|text|query|title|caption|body|url)(_|$)/;

/** The planted values a prop schema lets through. */
function leaksOf(label: string, schema: ZodType): string[] {
  const out: string[] = [];
  for (const [kind, value] of Object.entries(PLANTED)) {
    if (schema.safeParse(value).success) out.push(`${label} accepts ${kind}`);
    if (schema.safeParse([value]).success) out.push(`${label}[] accepts ${kind}`);
  }
  return out;
}

describe('the no-PII gate (P15 7.8 T07)', () => {
  it('catches a loose prop (the gate itself works)', () => {
    expect(leaksOf('probe', z.string())).toHaveLength(5);
    expect(leaksOf('probe', z.array(z.string().max(300)))).toHaveLength(5);
    expect(leaksOf('probe', z.uuid())).toEqual([]);
  });

  it('refuses a phone, an email, a URL and free text in every prop of every event', () => {
    const leaks = registered.flatMap((name) =>
      propsOf(name).flatMap(([prop, schema]) => leaksOf(`${name}.${prop}`, schema)),
    );
    expect(leaks).toEqual([]);
  });

  it('has no string prop named like personal data (has_note, query_length and the like are counts or flags)', () => {
    const named: string[] = [];
    for (const name of registered) {
      for (const [prop, schema] of propsOf(name)) {
        if (
          PERSONAL_NAME.test(prop) &&
          (schema.safeParse('x').success || schema.safeParse(['x']).success)
        ) {
          named.push(`${name}.${prop}`);
        }
      }
    }
    expect(named).toEqual([]);
  });
});
