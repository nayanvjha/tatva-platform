import { AdminChallenge, AdminEnrolment } from '@tatva/contracts';
import request from 'supertest';
import { bootstrapSuperAdmin } from '../src/cli/staff-bootstrap';
import { inviteStaff } from '../src/cli/staff';
import { base32Decode, hotp, stepAt } from '../src/common/totp';
import type { Harness } from './harness';

export const ADMIN_ORIGIN = 'http://admin.localhost:3000';
/** Fixture password; satisfies the staff policy (12+ characters). */
export const STAFF_PASSWORD = 'test-only-taxonomy-ledger-42';
export type StaffRole = 'ops' | 'support' | 'super_admin';

/** Invite (or bootstrap), set the password, enrol TOTP; returns the session cookie pair. */
export async function staffSession(h: Harness, email: string, role: StaffRole): Promise<string> {
  const server = h.app.getHttpServer();
  const invite =
    role === 'super_admin'
      ? await bootstrapSuperAdmin(h.db.db, { email, name: 'Founder Person' })
      : await inviteStaff(h.db.db, { email, name: 'Staff Person', role });
  const token = 'inviteToken' in invite ? invite.inviteToken! : '';
  const post = (path: string, body: object) =>
    request(server).post(`/api/v1/admin${path}`).set('Origin', ADMIN_ORIGIN).send(body);
  const ch = AdminChallenge.parse(
    (await post('/auth/password/set', { token, password: STAFF_PASSWORD }).expect(200)).body,
  );
  const en = AdminEnrolment.parse(
    (await post('/auth/2fa/enrol', { challenge_id: ch.challenge_id }).expect(200)).body,
  );
  const res = await post('/auth/2fa/enrol/confirm', {
    challenge_id: ch.challenge_id,
    code: hotp(base32Decode(en.secret_base32), stepAt(Date.now() / 1000)),
  }).expect(200);
  const raw = ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-tatva_admin='))!;
  return raw.split(';')[0]!;
}
