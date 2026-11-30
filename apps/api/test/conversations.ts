import { randomUUID } from 'node:crypto';
import { ConversationCreated, ConversationDetail, ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import type { Harness } from './harness';
import { bearer, memberFactory } from './member';
import { portfolioKit } from './portfolio';

export const CONV = '/api/v1/conversations';
export const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;
export const FIRST = 'Hello, we have a 3 BHK in Sector 56 and want the kitchen redone.';

/** Homeowners, verified professionals and enquiries through the real routes (P9). */
export function conversationKit(h: Harness, prefix: string) {
  const server = () => h.app.getHttpServer();
  const kit = portfolioKit(h, `${prefix}1`);
  const makeMember = memberFactory(h, `${prefix}2`);
  // Every member signs in from the same test address: clear the OTP buckets first.
  const homeowner: typeof makeMember = async (...args) => {
    await h.valkey.flushdb();
    return makeMember(...args);
  };

  /** A professional who passes `professionalPublicSql` (verified, active, active category). */
  async function verifiedPro(name: string) {
    await h.valkey.flushdb();
    const pro = await kit.professional(name);
    await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = now()
                   WHERE id = ${pro.proId}`;
    return pro;
  }

  const start = (token: string, body: object, key: string = randomUUID()) =>
    request(server()).post(CONV).set(bearer(token)).set('Idempotency-Key', key).send(body);

  const enquiryBody = (professionalId: string, text = FIRST, extra: object = {}) => ({
    professional_id: professionalId,
    first_message: { body: text, client_msg_id: randomUUID() },
    ...extra,
  });

  /** Starts an enquiry and returns the created conversation and first message. */
  async function enquire(token: string, professionalId: string, text = FIRST) {
    const res = await start(token, enquiryBody(professionalId, text));
    // Two answers on purpose (W0.07, AC-07): a helper; 201 starts a conversation, 200 returns the
    // open one the homeowner already has with this professional.
    if (res.status !== 201 && res.status !== 200) {
      throw new Error(`enquiry failed ${res.status}: ${JSON.stringify(res.body)}`);
    }
    return ConversationCreated.parse(res.body);
  }

  const detail = async (token: string, id: string) =>
    ConversationDetail.parse(
      (await request(server()).get(`${CONV}/${id}`).set(bearer(token)).expect(200)).body,
    );

  /** Writes a text message straight into the table (send arrives in phase 4.3). */
  async function insertMessage(
    conversationId: string,
    senderUserId: string,
    body = 'Thursday works.',
  ) {
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO messages (conversation_id, sender_user_id, kind, body, client_msg_id, created_at)
      VALUES (${conversationId}, ${senderUserId}, 'text', ${body}, ${randomUUID()}, clock_timestamp())
      RETURNING id`;
    await h.db.sql`UPDATE conversations SET last_message_at = now() WHERE id = ${conversationId}`;
    return row!.id;
  }

  return {
    server,
    kit,
    homeowner,
    verifiedPro,
    start,
    enquiryBody,
    enquire,
    detail,
    insertMessage,
  };
}
