import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Tx } from '../database/transaction';
import { ServerEventsService } from './server-events.service';

/**
 * Captures the values a real transaction would insert. `consent` is the member's latest
 * analytics consent action (D-P15-16), or null for none.
 */
function fakeTx(consent: 'given' | 'withdrawn' | null = 'given') {
  const rows: Record<string, unknown>[] = [];
  const tx = {
    execute: () => Promise.resolve(consent ? [{ action: consent }] : []),
    insert: () => ({
      values: (v: Record<string, unknown>) => {
        rows.push(v);
        return Promise.resolve();
      },
    }),
  } as unknown as Tx;
  return { tx, rows };
}

const actor = { userId: randomUUID(), role: 'professional' as const };
const professional_id = randomUUID();
const project_id = randomUUID();

describe('ServerEventsService (T05, D-P6-06)', () => {
  const events = new ServerEventsService();

  it('writes one pending server row with the entity id taken from the props', async () => {
    const { tx, rows } = fakeTx();
    await events.write(tx, actor, 'portfolio_deleted', {
      professional_id,
      project_id,
      was_published: true,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'portfolio_deleted',
      schemaVersion: 1,
      source: 'server',
      actorType: 'user',
      userId: actor.userId,
      role: 'professional',
      entityId: project_id,
      forwardState: 'pending',
      props: { professional_id, project_id, was_published: true },
    });
  });

  it('refuses an unknown name', async () => {
    const { tx, rows } = fakeTx();
    await expect(
      events.write(tx, actor, 'portfolio_renamed' as never, { project_id } as never),
    ).rejects.toThrow(/unknown server event/);
    expect(rows).toHaveLength(0);
  });

  it('refuses extra props, free text and missing props', async () => {
    const { tx, rows } = fakeTx();
    await expect(
      events.write(tx, actor, 'portfolio_hidden', {
        professional_id,
        project_id,
        is_moderation: false,
        title: 'Kitchen',
      } as never),
    ).rejects.toThrow(/props invalid/);
    await expect(
      events.write(tx, actor, 'portfolio_created', {
        professional_id,
        project_id,
        has_locality: true,
        ai_edited: false,
        source_screen_id: 'my kitchen',
      }),
    ).rejects.toThrow(/props invalid/);
    await expect(
      events.write(tx, actor, 'portfolio_hidden', { professional_id, project_id } as never),
    ).rejects.toThrow(/props invalid/);
    expect(rows).toHaveLength(0);
  });

  it('writes the P7 submit event for the owner, entity the case (13 §2.3)', async () => {
    const { tx, rows } = fakeTx();
    const case_id = randomUUID();
    await events.write(tx, actor, 'verification_submitted', {
      professional_id,
      case_id,
      doc_types: ['gov_photo_id', 'gst_certificate'],
      is_resubmission: false,
      category_id: randomUUID(),
      requires_registration: false,
    });
    expect(rows[0]).toMatchObject({ name: 'verification_submitted', entityId: case_id });
  });

  it('writes a staff decision as staff work, never forwarded (D-P7-35)', async () => {
    const { tx, rows } = fakeTx();
    const staffId = randomUUID();
    const case_id = randomUUID();
    await events.write(tx, { staffId }, 'verification_decided', {
      case_id,
      professional_id,
      outcome: 'needs_more',
      reason_codes: ['document_unreadable'],
      docs_needing_action: 1,
      coa_checked: false,
      hours_since_submitted: 3,
    });
    expect(rows[0]).toMatchObject({
      name: 'verification_decided',
      actorType: 'staff',
      staffId,
      userId: null,
      role: null,
      entityId: case_id,
      forwardState: 'never',
    });
  });

  it('writes a system event with the member it concerns as the subject', async () => {
    const { tx, rows } = fakeTx();
    await events.write(
      tx,
      { system: true, subjectUserId: actor.userId, role: 'professional' },
      'professional_verified',
      {
        professional_id,
        category_id: randomUUID(),
        locality_count: 2,
        is_first_verification: true,
        hours_since_submitted: 5,
      },
    );
    expect(rows[0]).toMatchObject({
      actorType: 'system',
      userId: actor.userId,
      staffId: null,
      role: 'professional',
      entityId: professional_id,
      forwardState: 'pending',
    });
  });

  it('refuses an event written with the wrong kind of actor', async () => {
    const { tx, rows } = fakeTx();
    await expect(
      events.write(tx, actor, 'professional_verified', {
        professional_id,
        category_id: randomUUID(),
        locality_count: 2,
        is_first_verification: true,
        hours_since_submitted: 5,
      }),
    ).rejects.toThrow(/needs a system actor/);
    await expect(
      events.write(tx, { staffId: randomUUID() }, 'portfolio_deleted', {
        professional_id,
        project_id,
        was_published: false,
      }),
    ).rejects.toThrow(/needs a user actor/);
    expect(rows).toHaveLength(0);
  });

  const search = {
    query_length: 8,
    matched_kind: 'category' as const,
    matched_category_id: randomUUID(),
    matched_service_id: null,
    matched_locality_id: null,
    category_id: null,
    locality_id: null,
    years_min: null,
    result_count: 0,
  };

  it('writes a P8 search event for a guest or a member, with no entity and no text', async () => {
    const { tx, rows } = fakeTx();
    await events.write(tx, { guest: true }, 'search_performed', search);
    await events.write(tx, { userId: actor.userId, role: 'homeowner' }, 'search_no_results', {
      ...search,
      suggestion_count: 2,
    });
    expect(rows[0]).toMatchObject({ actorType: 'guest', userId: null, entityId: null });
    expect(rows[1]).toMatchObject({ actorType: 'user', userId: actor.userId, entityId: null });
    await expect(
      events.write(tx, { guest: true }, 'search_performed', { ...search, q: 'wardrobe' } as never),
    ).rejects.toThrow(/props invalid/);
    await expect(
      events.write(tx, { staffId: randomUUID() }, 'search_performed', search),
    ).rejects.toThrow(/needs a viewer actor/);
  });

  it('writes a lead as a guest event that is never forwarded', async () => {
    const { tx, rows } = fakeTx();
    await events.write(tx, { guest: true }, 'lead_submitted', {
      lead_kind: 'contact',
      category_id: null,
      locality_id: null,
      utm_source: 'whatsapp',
      utm_medium: null,
      utm_campaign: null,
    });
    expect(rows[0]).toMatchObject({ actorType: 'guest', forwardState: 'never', entityId: null });
  });

  it('writes a member row never when the analytics purpose is not given (D-P15-16)', async () => {
    for (const consent of [null, 'withdrawn'] as const) {
      const { tx, rows } = fakeTx(consent);
      await events.write(tx, actor, 'portfolio_deleted', {
        professional_id,
        project_id,
        was_published: false,
      });
      expect(rows[0]).toMatchObject({ forwardState: 'never' });
    }
  });
});
