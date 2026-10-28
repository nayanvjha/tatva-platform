import type { AdminReportCase } from '@tatva/contracts';
import { uid } from './operations-routes';

/** Stub queue ids (stub-api.ts `reportsList`). */
export const MESSAGE_REPORT = uid(412);
export const PROJECT_REPORT = uid(411);
export const PHOTO_REPORT = uid(413);
export const AI_REPORT = uid(414);
export const USER_REPORT = uid(415);
export const BOARD_REPORT = uid(416);
export const SUBJECT = uid(482);
export const ME = '00000000-0000-4000-8000-000000000e2e';

const at = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

/** ADM-26 "Message report, default": Rohit Bansal's message to a homeowner. */
export function messageCase(over: Partial<AdminReportCase> = {}): AdminReportCase {
  return {
    report: {
      id: MESSAGE_REPORT,
      reason: 'abuse',
      severity: 'high',
      status: 'in_review',
      note: 'He kept messaging after I said I had chosen someone else.',
      created_at: at(3),
      auto_hidden_at: null,
      assigned_staff: { id: ME, name: 'Meera Nair' },
      decided_at: null,
      decided_by: null,
    },
    reporter: { user_id: uid(481), role: 'homeowner' },
    subject: { user_id: SUBJECT, name: 'Rohit Bansal', role: 'professional', status: 'active' },
    target: {
      type: 'message',
      conversation_id: uid(491),
      message_id: uid(492),
      excerpt: [
        {
          id: uid(493),
          sender_role: 'homeowner',
          body: 'I would prefer to close this conversation now.',
          kind: 'text',
          sent_at: at(3.2),
          is_reported: false,
          hidden: false,
        },
        {
          id: uid(492),
          sender_role: 'professional',
          body: 'Reply today or I will come to your building.',
          kind: 'text',
          sent_at: at(3.1),
          is_reported: true,
          hidden: false,
        },
        {
          id: uid(494),
          sender_role: 'homeowner',
          body: 'Please stop messaging me.',
          kind: 'text',
          sent_at: at(3),
          is_reported: false,
          hidden: false,
        },
      ],
    },
    other_reports_on_target: [],
    subject_history: {
      prior_actions: [
        { action: 'warn', reason_code: 'abuse', created_at: '2026-09-26T05:50:00.000Z' },
      ],
      copyright_strikes: 0,
      account_status: 'active',
    },
    allowed_actions: ['dismiss', 'hide', 'warn', 'suspend'],
    decision: null,
    ...over,
  };
}

export function projectCase(over: Partial<AdminReportCase> = {}): AdminReportCase {
  const base = messageCase();
  return {
    ...base,
    report: {
      ...base.report,
      id: PROJECT_REPORT,
      reason: 'copyright',
      severity: 'normal',
      note: 'Photos 2 and 4 are from our project.',
    },
    subject: { user_id: SUBJECT, name: 'Sharma Woodworks', role: 'professional', status: 'active' },
    target: {
      type: 'portfolio_project',
      project_id: uid(495),
      title: 'Wardrobe wall, Sector 56 apartment',
      status: 'published',
      image_file_ids: [uid(496), uid(497)],
    },
    subject_history: { prior_actions: [], copyright_strikes: 0, account_status: 'active' },
    ...over,
  };
}

export function photoCase(over: Partial<AdminReportCase> = {}): AdminReportCase {
  const base = messageCase();
  return {
    ...base,
    report: {
      ...base.report,
      id: PHOTO_REPORT,
      reason: 'inappropriate',
      auto_hidden_at: at(2),
      note: null,
    },
    target: {
      type: 'portfolio_image',
      image_id: uid(498),
      file_id: uid(31),
      project_id: uid(495),
      status: 'held_for_review',
    },
    other_reports_on_target: [
      { id: uid(4131), reason: 'inappropriate', created_at: at(2.5) },
      { id: uid(4132), reason: 'other', created_at: at(2.4) },
    ],
    allowed_actions: ['dismiss', 'hide', 'warn', 'suspend'],
    ...over,
  };
}

export function userCase(over: Partial<AdminReportCase> = {}): AdminReportCase {
  const base = messageCase();
  return {
    ...base,
    report: { ...base.report, id: USER_REPORT, reason: 'fake', severity: 'normal' },
    subject: { user_id: SUBJECT, name: 'Vikram Chauhan', role: 'professional', status: 'active' },
    target: {
      type: 'user',
      user_id: SUBJECT,
      name: 'Vikram Chauhan',
      roles: ['professional'],
      status: 'active',
    },
    subject_history: { prior_actions: [], copyright_strikes: 0, account_status: 'active' },
    allowed_actions: ['dismiss', 'warn', 'suspend'],
    ...over,
  };
}

export function aiCase(over: Partial<AdminReportCase> = {}): AdminReportCase {
  const base = messageCase();
  return {
    ...base,
    report: { ...base.report, id: AI_REPORT, reason: 'inappropriate', severity: 'normal' },
    subject: null,
    target: {
      type: 'ai_output',
      run_id: uid(499),
      output_id: uid(500),
      capability: 'room_concept',
      provenance: { model: 'fake-model-1', style: 'warm minimal' },
    },
    subject_history: { prior_actions: [], copyright_strikes: 0, account_status: null },
    allowed_actions: ['dismiss', 'hide'],
    ...over,
  };
}

export function boardCase(over: Partial<AdminReportCase> = {}): AdminReportCase {
  const base = messageCase();
  return {
    ...base,
    report: { ...base.report, id: BOARD_REPORT, reason: 'spam', severity: 'normal' },
    target: {
      type: 'board',
      board_id: uid(501),
      title: 'Kitchen ideas',
      item_count: 14,
      preview_file_ids: [uid(502)],
    },
    subject_history: { prior_actions: [], copyright_strikes: 0, account_status: 'active' },
    ...over,
  };
}

/** A case decided "Hide content" by Meera Nair, opened later. */
export function decidedHide(c: AdminReportCase): AdminReportCase {
  return {
    ...c,
    report: {
      ...c.report,
      status: 'actioned',
      decided_at: at(1),
      decided_by: { id: uid(90), name: 'Meera Nair' },
    },
    allowed_actions: [],
    decision: {
      action: 'hide',
      reason_code: 'copyright',
      decided_at: at(1),
      decided_by: { id: uid(90), name: 'Meera Nair' },
    },
  };
}
