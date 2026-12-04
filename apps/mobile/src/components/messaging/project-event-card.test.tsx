import { fireEvent, render, screen } from '@testing-library/react-native';
import type { Message, ProjectEventCardPayload, ProjectEventKind } from '@tatva/contracts';
import { renderMessage, type RenderContext } from './MessageRenderer';
import { projectCardHref, projectCardView } from './ProjectEventCard';

/** PR1.3 chat cards (sheet "Chat cards"): one layout per event kind, from both seats. */

const PID = '00000000-0000-4000-8000-0000000000a1';
const card = (kind: ProjectEventKind, over: Partial<ProjectEventCardPayload> = {}) =>
  ({
    type: 'project_event',
    event_id: '00000000-0000-4000-8000-0000000000b1',
    project_id: PID,
    kind,
    title: 'Kitchen and living room',
    professional_name: 'Ankit Mehra',
    version: 1,
    total_paise: 12_637_800,
    ...over,
  }) as ProjectEventCardPayload;

const message = (c: ProjectEventCardPayload | null, sender: Message['sender'] = 'counterpart') =>
  ({
    id: '00000000-0000-4000-8000-0000000000c9',
    kind: 'project_event',
    sender,
    body: 'Ankit sent an estimate for Kitchen and living room. Update Tatva to open it.',
    call_link: null,
    system_event: null,
    attachments: [],
    hidden: false,
    hidden_state: null,
    reported_by_me: false,
    client_msg_id: null,
    created_at: '2026-11-06T10:40:00.000Z',
    ...(c ? { project_event: c } : {}),
  }) as Message;

const ctx = (viewer: 'homeowner' | 'professional', onOpenProject = jest.fn()): RenderContext => ({
  viewer,
  counterpartFirst: viewer === 'homeowner' ? 'Ankit' : 'Priya',
  readOnly: false,
  offline: false,
  onOpenProject,
});

describe('project cards', () => {
  it('homeowner thread: proposed, accepted, change sent, change accepted', () => {
    expect(projectCardView(card('project_proposed'), 'homeowner', false, 'Ankit')).toMatchObject({
      title: 'Ankit proposed a project',
      line: 'Kitchen and living room',
      amountLabel: 'Estimate total',
      action: 'Review estimate',
    });
    expect(projectCardView(card('estimate_accepted'), 'homeowner', true, 'Ankit')).toMatchObject({
      title: 'You accepted the estimate',
      line: 'Version 1',
      amountLabel: 'Agreed amount',
      pill: 'accepted',
    });
    const change = projectCardView(
      card('change_sent', { version: 2, reason: 'Client asked for a tall unit.' }),
      'homeowner',
      false,
      'Ankit',
    );
    expect(change).toMatchObject({
      title: 'Ankit changed the estimate',
      line: 'Version 2. Client asked for a tall unit.',
      amountLabel: 'New total',
      action: 'See the changes',
    });
    expect(projectCardHref(change.target)).toBe(`/record/${PID}/changes/2`);
    expect(
      projectCardView(card('change_accepted', { version: 2 }), 'homeowner', true, 'Ankit'),
    ).toMatchObject({ title: 'You accepted the changes', amountLabel: 'Agreed amount' });
  });

  it('professional thread: proposed, declined (opens the editor), cancelled with no amount', () => {
    expect(projectCardView(card('project_proposed'), 'professional', true, 'Priya')).toMatchObject({
      title: 'You proposed a project',
      action: 'Open project',
    });
    const declined = projectCardView(card('estimate_declined'), 'professional', false, 'Priya');
    expect(declined).toMatchObject({
      title: 'Priya asked for changes',
      line: 'Version 1 declined',
      pill: 'changesAsked',
      action: 'Edit estimate',
      amount: null,
    });
    expect(projectCardHref(declined.target)).toBe(`/record/${PID}/edit`);
    const cancelled = projectCardView(
      card('project_cancelled', {
        title: 'Bedroom wardrobes',
        cancel_code: 'by_homeowner',
        reason: 'We have decided to wait until March.',
        total_paise: undefined,
      }),
      'professional',
      false,
      'Priya',
    );
    expect(cancelled).toMatchObject({
      title: 'Project cancelled',
      line: 'Bedroom wardrobes. Reason: We have decided to wait until March.',
      amount: null,
      pill: 'cancelled',
    });
  });

  it('a card written by the deletion job reads "account closed" and has no reason', () => {
    expect(
      projectCardView(
        card('project_cancelled', { total_paise: undefined }),
        'homeowner',
        false,
        'A',
      ),
    ).toMatchObject({
      title: 'Project cancelled: account closed',
      line: 'Kitchen and living room',
    });
  });

  it('W4.04 milestone cards open the milestone and carry no amount', () => {
    const mid = '22222222-2222-4222-8222-222222222222';
    const sub = projectCardView(
      card('milestone_submitted', { milestone_id: mid, milestone_title: 'Carcass installed' }),
      'homeowner',
      false,
      'Ankit',
    );
    expect(sub).toMatchObject({
      title: 'Ankit submitted a milestone for confirmation',
      line: 'Carcass installed',
      amount: null,
      action: 'See and confirm',
    });
    expect(projectCardHref(sub.target)).toMatch(new RegExp(`/milestones/${mid}$`));
    const moved = projectCardView(
      card('milestone_date_moved', {
        milestone_id: mid,
        milestone_title: 'Carcass installed',
        reason: 'Material delayed by supplier',
      }),
      'homeowner',
      false,
      'Ankit',
    );
    expect(moved.line).toBe('Carcass installed. Material delayed by supplier');
    expect(
      projectCardView(
        card('milestone_confirmed', { milestone_id: mid }),
        'professional',
        false,
        'Priya',
      ).title,
    ).toBe('Priya confirmed a milestone');
  });

  it('W4.01 snag cards open the snag; other issue kinds use the default card', () => {
    const iid = '33333333-3333-4333-8333-333333333333';
    const raised = projectCardView(
      card('issue_raised', { issue_id: iid, issue_title: 'Shutter hinge loose' }),
      'professional',
      false,
      'Priya',
    );
    expect(raised).toMatchObject({
      title: 'Priya added a snag: Shutter hinge loose',
      line: 'Kitchen and living room',
      amount: null,
      action: 'Open snag',
    });
    expect(projectCardHref(raised.target)).toBe(`/record/${PID}/issues/${iid}`);
    const accepted = projectCardView(
      card('issue_accepted', { issue_id: iid, issue_title: 'Shutter hinge loose' }),
      'professional',
      false,
      'Priya',
    );
    expect(accepted.title).toBe('Priya accepted the fix: Shutter hinge loose');
    expect(projectCardHref(accepted.target)).toBe(`/record/${PID}/issues/${iid}`);
    expect(
      projectCardView(
        card('issue_raised', { issue_id: iid, issue_title: 'Choose grout colour' }),
        'homeowner',
        true,
        'Ankit',
      ).title,
    ).toBe('You added a snag: Choose grout colour');
    const noId = projectCardView(card('issue_accepted'), 'homeowner', false, 'Ankit');
    expect(noId.title).toBe('Ankit accepted a fix');
    expect(projectCardHref(noId.target)).toBe(`/record/${PID}`);
    expect(
      projectCardView(card('issue_fixed', { issue_id: iid }), 'homeowner', false, 'Ankit'),
    ).toMatchObject({
      title: 'Project updated',
      action: 'Open project',
    });
  });

  it('estimate sent after a decline reads as a new estimate', () => {
    expect(
      projectCardView(card('estimate_sent', { version: 2 }), 'homeowner', false, 'Ankit'),
    ).toMatchObject({
      title: 'Ankit sent a new estimate',
      line: 'Version 2. Kitchen and living room',
    });
  });

  it('renders through the message registry and opens the project on tap', () => {
    const open = jest.fn();
    render(<>{renderMessage(message(card('project_proposed')), ctx('homeowner', open))}</>);
    expect(screen.getByText('Ankit proposed a project')).toBeTruthy();
    expect(screen.getByText('₹1,26,378')).toBeTruthy();
    fireEvent.press(screen.getByTestId('project-card-project_proposed'));
    expect(open).toHaveBeenCalledWith(`/record/${PID}`);
  });

  it('a system card (no sender) renders on the left; a card without a payload shows its text', () => {
    render(
      <>
        {renderMessage(
          message(card('project_cancelled', { total_paise: undefined }), 'system'),
          ctx('homeowner'),
        )}
      </>,
    );
    expect(screen.getByText('Project cancelled: account closed')).toBeTruthy();
    screen.unmount();
    render(<>{renderMessage(message(null), ctx('homeowner'))}</>);
    expect(
      screen.getByText(
        'Ankit sent an estimate for Kitchen and living room. Update Tatva to open it.',
      ),
    ).toBeTruthy();
  });

  it('every kind renders without an amount when the card has none', () => {
    for (const k of [
      'project_proposed',
      'estimate_sent',
      'estimate_accepted',
      'change_sent',
      'change_accepted',
      'estimate_declined',
      'project_cancelled',
    ] as const) {
      const { unmount } = render(
        <>{renderMessage(message(card(k, { total_paise: undefined })), ctx('professional'))}</>,
      );
      expect(screen.getByTestId(`project-card-${k}`)).toBeTruthy();
      expect(screen.queryByText(/₹/)).toBeNull();
      unmount();
    }
  });
});
