import { ProjectActivityItem, ProjectEventKind } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { activityItem, type ActivityRow } from './project-activity.service';

/** P0.2: the per-kind allowlist that turns a `project_events` row into what one side may read. */

const HO = '11111111-1111-4111-8111-111111111111';
const PRO = '22222222-2222-4222-8222-222222222222';
const MID = '33333333-3333-4333-8333-333333333333';
const IID = '44444444-4444-4444-8444-444444444444';

const people = {
  homeowner_user_id: HO,
  pro_user_id: PRO,
  professional_name: 'Sharma Interiors',
  pro_deleted: false,
  pro_user_status: 'active',
  pro_business_name: 'Sharma Interiors',
  pro_display_name: 'Ankit Sharma',
  ho_status: 'active',
  ho_name: 'Priya Kapoor',
};

const row = (over: Partial<ActivityRow>): ActivityRow => ({
  id: '55555555-5555-4555-8555-555555555555',
  kind: 'estimate_sent',
  actor_user_id: PRO,
  payload: {},
  created_at: '2026-12-12T09:48:00.000Z',
  sort_at: '2026-12-12T09:48:00.123456Z',
  milestone_title: null,
  issue_title: null,
  ...over,
});

const both = ['homeowner', 'professional'] as const;

describe('activityItem', () => {
  it('classifies every event kind (the contract parses each)', () => {
    for (const kind of ProjectEventKind.options) {
      const payload = kind === 'project_updated' ? { change: 'created' } : {};
      const item = activityItem(row({ kind, payload }), people, PRO, 'professional');
      expect(item, kind).not.toBeNull();
      expect(() => ProjectActivityItem.parse(item)).not.toThrow();
    }
  });

  it('estimate accepted: version and the homeowner as actor, me from the reader', () => {
    const r = row({ kind: 'estimate_accepted', actor_user_id: HO, payload: { version: 2 } });
    expect(activityItem(r, people, HO, 'homeowner')).toMatchObject({
      group: 'estimate',
      version: 2,
      actor: { side: 'homeowner', display_name: 'Priya Kapoor', is_me: true },
    });
    expect(activityItem(r, people, PRO, 'professional')?.actor?.is_me).toBe(false);
  });

  it('milestone confirmed carries the milestone id and its current title', () => {
    const r = row({
      kind: 'milestone_confirmed',
      actor_user_id: HO,
      payload: { milestone_id: MID },
      milestone_title: 'Shutters fitted',
    });
    expect(activityItem(r, people, PRO, 'professional')).toMatchObject({
      group: 'milestone',
      milestone: { id: MID, title: 'Shutters fitted' },
      issue: null,
      version: null,
    });
  });

  it('never passes free text, approval ids, notes or line keys through', () => {
    const cases: Partial<ActivityRow>[] = [
      {
        kind: 'project_closed',
        actor_user_id: HO,
        payload: { approval_id: MID, from: 'handover', to: 'closed', version: 1, not_done: 2 },
      },
      {
        kind: 'issue_reopened',
        actor_user_id: HO,
        payload: { issue_id: IID, from: 'fixed', to: 'reopened', reason: 'Still loose, see photo' },
      },
      {
        kind: 'handover_line_checked',
        payload: { line_key: 'kitchen:base-cabinets', from: null, to: 'done', note: 'private' },
      },
      {
        kind: 'milestone_date_moved',
        payload: {
          milestone_id: MID,
          from_date: '2026-12-20',
          to_date: '2026-12-27',
          reason: 'rain',
        },
      },
      {
        kind: 'project_cancelled',
        payload: { cancel_code: 'by_professional', from_status: 'active' },
      },
    ];
    for (const c of cases) {
      for (const side of both) {
        const item = activityItem(row(c), people, HO, side);
        const text = JSON.stringify(item);
        expect(text).not.toMatch(/reason|note|approval|line_key|Still loose|private|rain|not_done/);
      }
    }
    const moved = activityItem(row(cases[3]!), people, HO, 'homeowner');
    expect(moved).toMatchObject({ from_date: '2026-12-20', to_date: '2026-12-27' });
    const closed = activityItem(row(cases[0]!), people, HO, 'homeowner');
    expect(closed).toMatchObject({ version: 1, from: 'handover', to: 'closed' });
  });

  it('hides the professional draft-estimate work from the homeowner only', () => {
    for (const change of ['estimate_filled_from_plan', 'estimate_recalculated_from_plan']) {
      const r = row({
        kind: 'project_updated',
        payload: { change, plan_id: MID, plan_version: 3, lines: 4 },
      });
      expect(activityItem(r, people, HO, 'homeowner')).toBeNull();
      const pro = activityItem(r, people, PRO, 'professional');
      expect(pro?.fields).toEqual([change]);
      expect(JSON.stringify(pro)).not.toContain(MID);
    }
    // An unknown future change is the professional's until it is classified.
    const unknown = row({ kind: 'project_updated', payload: { change: 'something_new' } });
    expect(activityItem(unknown, people, HO, 'homeowner')).toBeNull();
    expect(activityItem(unknown, people, PRO, 'professional')).toBeNull();
  });

  it('shared project updates show to both: created, title, board, design version', () => {
    const created = row({ kind: 'project_updated', payload: { change: 'created' } });
    const design = row({
      kind: 'project_updated',
      actor_user_id: HO,
      payload: { fields: ['design', 'secret_field'], design_version: 7 },
    });
    for (const side of both) {
      expect(activityItem(created, people, HO, side)?.fields).toEqual(['created']);
      expect(activityItem(design, people, HO, side)).toMatchObject({
        fields: ['design'],
        version: 7,
      });
    }
  });

  it('malformed values drop to null; unknown kinds and strangers are not rows', () => {
    const r = row({
      kind: 'issue_raised',
      actor_user_id: '99999999-9999-4999-8999-999999999999',
      payload: { issue_id: 'not-a-uuid', from: 'DROP TABLE', to: 'open' },
    });
    expect(activityItem(r, people, HO, 'homeowner')).toMatchObject({
      actor: null,
      issue: null,
      from: null,
      to: 'open',
    });
    expect(activityItem(row({ kind: 'nope' }), people, HO, 'homeowner')).toBeNull();
  });

  it('the deletion job cancel has no actor and keeps its code', () => {
    const r = row({
      kind: 'project_cancelled',
      actor_user_id: null,
      payload: { cancel_code: 'account_closed' },
    });
    expect(activityItem(r, people, HO, 'homeowner')).toMatchObject({
      actor: null,
      cancel_code: 'account_closed',
    });
  });
});
