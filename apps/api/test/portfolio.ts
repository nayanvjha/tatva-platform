import { randomUUID } from 'node:crypto';
import {
  ErrorEnvelope,
  PortfolioImage,
  PortfolioProjectDetail,
  ProfessionalSelf,
} from '@tatva/contracts';
import request from 'supertest';
import type { Harness } from './harness';
import { bearer, memberFactory } from './member';
import { uploads } from './uploads';

export const BASE = '/api/v1/professionals/me/portfolio-projects';
export const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;

/** Professionals with a profile, projects and photos, through the real routes. */
/**
 * `.expect(status)` that names the error body when the status differs, so an intermittent
 * failure says which code it was (a bare supertest message gives the status only).
 */
export const statusWithBody = (status: number) => (res: { status: number; body: unknown }) => {
  if (res.status !== status)
    throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
};

export function portfolioKit(h: Harness, phonePrefix: string) {
  const server = () => h.app.getHttpServer();
  const member = memberFactory(h, phonePrefix);
  const files = uploads(h);

  async function categoryId(slug: string): Promise<string> {
    const [row] = await h.db.sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = ${slug}`;
    return row!.id;
  }

  /** A member with the professional role and a profile (primary category carpenters). */
  async function professional(name: string, primary = 'carpenters') {
    const m = await member(name);
    const self = ProfessionalSelf.parse(
      (
        await request(server())
          .post('/api/v1/professionals/me')
          .set(bearer(m.token))
          .send({ primary_category_id: await categoryId(primary) })
          .expect(statusWithBody(201))
      ).body,
    );
    return { ...m, proId: self.id };
  }

  const create = (token: string, body: object, key: string = randomUUID()) =>
    request(server()).post(BASE).set(bearer(token)).set('Idempotency-Key', key).send(body);

  async function project(token: string, body: object = { title: 'Modular kitchen' }) {
    return PortfolioProjectDetail.parse((await create(token, body).expect(201)).body);
  }

  const patch = (token: string, id: string, body: object) =>
    request(server()).patch(`${BASE}/${id}`).set(bearer(token)).send(body);

  const detail = async (token: string, id: string) =>
    PortfolioProjectDetail.parse(
      (await request(server()).get(`${BASE}/${id}`).set(bearer(token)).expect(200)).body,
    );

  const attachRaw = (token: string, projectId: string, body: object, key = randomUUID()) =>
    request(server())
      .post(`${BASE}/${projectId}/images`)
      .set(bearer(token))
      .set('Idempotency-Key', key)
      .send(body);

  async function attach(token: string, projectId: string, fileId: string) {
    return PortfolioImage.parse(
      (await attachRaw(token, projectId, { file_id: fileId }).expect(201)).body,
    );
  }

  /** A new portfolio photo in the given moderation state, attached to the project. */
  async function photo(
    token: string,
    projectId: string,
    moderation: Parameters<typeof files.portfolioFile>[1] = 'approved',
  ) {
    return attach(token, projectId, await files.portfolioFile(token, moderation));
  }

  /** A published project with `n` approved photos and rights confirmed. */
  async function published(token: string, n = 1, title = 'Living room') {
    const p = await project(token, { title, rights_confirmed: true });
    for (let i = 0; i < n; i += 1) await photo(token, p.id);
    await patch(token, p.id, { status: 'published' }).expect(200);
    return detail(token, p.id);
  }

  const self = async (token: string) =>
    ProfessionalSelf.parse(
      (await request(server()).get('/api/v1/professionals/me').set(bearer(token)).expect(200)).body,
    );

  return {
    member,
    files,
    categoryId,
    professional,
    create,
    project,
    patch,
    detail,
    attachRaw,
    attach,
    photo,
    published,
    self,
  };
}
