import { describe, expect, it } from 'vitest';
import {
  CallLinkHostsSetting,
  ConversationDetail,
  CreateConversation,
  DeclineEnquiry,
  Message,
  MessagesQuery,
  MessagingLimitsSetting,
  SendMessage,
} from './conversations';
import { HomeFeed, ProfileViewer } from './discovery';
import { SERVER_EVENT_ACTOR, SERVER_EVENT_ENTITY, SERVER_EVENT_PROPS } from './events';

const uuid = () => crypto.randomUUID();
const now = '2026-10-25T10:00:00Z';

describe('conversation contracts (P9, P12)', () => {
  it('parses the seeded settings (seed 001 lines 24 and 25)', () => {
    expect(
      MessagingLimitsSetting.parse({
        enquiries_per_24h: 10,
        messages_per_hour: 60,
        min_first_message_chars: 20,
        max_attachments: 5,
        reenquiry_after_days: 30,
      }).reenquiry_after_days,
    ).toBe(30);
    expect(CallLinkHostsSetting.parse(['meet.google.com', 'zoom.us', '*.zoom.us'])).toHaveLength(3);
    expect(CallLinkHostsSetting.safeParse(['https://zoom.us']).success).toBe(false);
    expect(CallLinkHostsSetting.safeParse(['*']).success).toBe(false);
  });

  it('accepts no files while images are cut (D-P9-10)', () => {
    const base = {
      professional_id: uuid(),
      first_message: { body: 'Hello there', client_msg_id: uuid() },
    };
    expect(CreateConversation.safeParse(base).success).toBe(true);
    expect(
      CreateConversation.safeParse({
        ...base,
        first_message: { ...base.first_message, file_ids: [] },
      }).success,
    ).toBe(true);
    expect(
      CreateConversation.safeParse({
        ...base,
        first_message: { ...base.first_message, file_ids: [uuid()] },
      }).success,
    ).toBe(false);
    expect(
      CreateConversation.safeParse({
        ...base,
        first_message: { body: 'x'.repeat(4001), client_msg_id: uuid() },
      }).success,
    ).toBe(false);
  });

  it('sends text by default and call links by kind', () => {
    expect(SendMessage.safeParse({ body: 'Thursday works', client_msg_id: uuid() }).success).toBe(
      true,
    );
    expect(
      SendMessage.safeParse({
        kind: 'call_link',
        url: 'https://meet.google.com/a',
        client_msg_id: uuid(),
      }).success,
    ).toBe(true);
    expect(SendMessage.safeParse({ body: '   ', client_msg_id: uuid() }).success).toBe(false);
    expect(
      SendMessage.safeParse({ kind: 'call_link', body: 'x', client_msg_id: uuid() }).success,
    ).toBe(false);
  });

  it('never takes cursor and since together (D-P9-11)', () => {
    expect(MessagesQuery.safeParse({ since: now }).success).toBe(true);
    expect(MessagesQuery.safeParse({ cursor: 'abc' }).success).toBe(true);
    expect(MessagesQuery.safeParse({ cursor: 'abc', since: now }).success).toBe(false);
  });

  it('needs a note only for other (D-P9-04)', () => {
    expect(DeclineEnquiry.safeParse({ reason_code: 'fully_booked' }).success).toBe(true);
    expect(DeclineEnquiry.safeParse({ reason_code: 'other' }).success).toBe(false);
    expect(DeclineEnquiry.safeParse({ reason_code: 'other', note: 'Too far' }).success).toBe(true);
    expect(DeclineEnquiry.safeParse({ reason_code: 'other', note: 'x'.repeat(501) }).success).toBe(
      false,
    );
  });

  it('shapes a message and a detail with no attachments or receipts', () => {
    const message = {
      id: uuid(),
      kind: 'call_link',
      sender: 'counterpart',
      body: null,
      call_link: { url: 'https://meet.google.com/a', host_label: 'Google Meet', replaced: false },
      system_event: null,
      attachments: [],
      hidden: false,
      hidden_state: null,
      reported_by_me: false,
      client_msg_id: null,
      created_at: now,
    };
    expect(Message.safeParse(message).success).toBe(true);
    expect(Message.safeParse({ ...message, attachments: [{ file_id: uuid() }] }).success).toBe(
      false,
    );
    const detail = {
      id: uuid(),
      status: 'declined',
      origin: 'enquiry',
      counterpart: { kind: 'homeowner', name: 'Ritu', is_former_member: false },
      category: null,
      last_message: null,
      last_message_at: now,
      unread_count: 0,
      can_send: false,
      read_only_reason: 'declined',
      has_open_consultation: false,
      created_at: now,
      enquiry_at: now,
      locality: null,
      declined: { reason_code: 'fully_booked', note: null, declined_at: now },
      reenquiry_after: null,
      can_decline: false,
      counterpart_last_read_at: null,
      consultations: [],
    };
    expect(ConversationDetail.safeParse(detail).success).toBe(true);
    expect(
      ConversationDetail.safeParse({
        ...detail,
        counterpart: {
          kind: 'homeowner',
          name: 'Ritu',
          is_former_member: false,
          phone: '+919800000000',
        },
      }).success,
    ).toBe(false);
  });

  it('types the profile viewer status and the home conversations (D-P8-19, D-P8-40)', () => {
    const viewer = {
      is_self: false,
      saved: false,
      conversation_id: uuid(),
      conversation_status: 'new',
      can_contact: true,
      contact_disabled_reason: null,
      reenquiry_after: null,
      following: false,
      reported_at: null,
    };
    expect(ProfileViewer.safeParse(viewer).success).toBe(true);
    expect(ProfileViewer.safeParse({ ...viewer, conversation_status: 'open' }).success).toBe(false);
    expect(HomeFeed.shape.conversations.safeParse([]).success).toBe(true);
  });

  it('keeps messaging events free of text (13 §1.2)', () => {
    const sent = SERVER_EVENT_PROPS.message_sent;
    const props = {
      conversation_id: uuid(),
      sender_role: 'professional',
      attachment_count: 0,
      is_first_reply: true,
      seconds_since_enquiry: 3600,
    };
    expect(sent.safeParse(props).success).toBe(true);
    expect(sent.safeParse({ ...props, body: 'hello' }).success).toBe(false);
    expect(
      SERVER_EVENT_PROPS.enquiry_declined.safeParse({
        conversation_id: uuid(),
        professional_id: uuid(),
        reason_code: 'other',
        has_note: true,
        hours_since_enquiry: 2,
        note: 'Too far',
      }).success,
    ).toBe(false);
    expect(SERVER_EVENT_ENTITY.enquiry_created).toBe('conversation_id');
    expect(SERVER_EVENT_ACTOR.message_sent).toBe('user');
  });
});
