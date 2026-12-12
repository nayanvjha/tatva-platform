import type { BoardCardPayload, Message } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import type { ReactNode } from 'react';
import { formatTime } from '@/lib/dates';
import { BriefMessageCard } from '../ai/BriefMessageCard';
import { DocumentMessageCard } from '../pro-tools/DocumentMessageCard';
import { BoardMessageCard } from '../canvas/BoardMessageCard';
import { CallLinkCard } from './CallLink';
import { ProjectEventCard } from './ProjectEventCard';
import { ProjectShareCard } from './ProjectShareCard';
import { BUBBLE, SYSTEM } from './copy';
import { DeliveryLine, MessageBubble, SystemLine, type Delivery } from './ThreadParts';

/** What every renderer may need, from the thread screen (M-02). */
export interface RenderContext {
  viewer: 'homeowner' | 'professional';
  /** The other person's first name ("Meera"). */
  counterpartFirst: string;
  /** The conversation can no longer be written to (declined, closed, unavailable). */
  readOnly: boolean;
  offline: boolean;
  /** Delivery of the viewer's own message (optimistic sends); server messages are `sent`. */
  delivery?: Delivery;
  /** The decline note, shown under the decline line (M-02 "Declined, other reason with note"). */
  declineNote?: string | null;
  /** The viewer's own latest call link may be edited (D-P12-05). */
  latestOwnCallLinkId?: string | null;
  onRetry?: (message: Message) => void;
  onLongPress?: (message: Message) => void;
  onJoin?: (url: string) => void;
  onCopyLink?: (url: string) => void;
  onEditLink?: (url: string) => void;
  /** A board card (MB-3): the owner opens B-02, the recipient B-06. */
  onOpenBoard?: (card: BoardCardPayload, mine: boolean) => void;
  /** PR-1: a project card opens the project record (PR-01, PR-03 or PR-11). */
  onOpenProject?: (href: string) => void;
  /** P2.5: a shared-project card opens the Shared project screen (087). */
  onOpenProjectShare?: (shareId: string) => void;
}

type Renderer = (message: Message, ctx: RenderContext) => ReactNode;

/** The system line copy for each event type (D-P9-23), from the viewer's side. */
export function systemText(message: Message, ctx: RenderContext): string | null {
  const e = message.system_event;
  if (!e) return null;
  const name = ctx.counterpartFirst;
  switch (e.type) {
    case 'enquiry_declined':
      if (!e.reason_code) return null;
      return ctx.viewer === 'homeowner'
        ? SYSTEM.declined(name, e.reason_code)
        : SYSTEM.declinedByYou(e.reason_code);
    case 'enquiry_reopened':
      return ctx.viewer === 'professional' ? SYSTEM.reopened(name) : null;
    case 'professional_unavailable':
      return ctx.viewer === 'homeowner' ? SYSTEM.unavailable(name) : SYSTEM.unavailableSelf;
    case 'professional_available':
      return ctx.viewer === 'homeowner' ? SYSTEM.available(name) : SYSTEM.availableSelf;
    case 'member_left':
      return SYSTEM.memberLeft;
    default:
      return null;
  }
}

const text: Renderer = (m, ctx) => {
  const mine = m.sender === 'me';
  const time = formatTime(m.created_at);
  return (
    <MessageBubble
      text={m.body ?? ''}
      mine={mine}
      hidden={m.hidden}
      hiddenState={m.hidden_state}
      reportedByMe={m.reported_by_me}
      onLongPress={ctx.onLongPress ? () => ctx.onLongPress!(m) : undefined}
      footer={
        mine ? (
          <DeliveryLine
            state={ctx.delivery ?? 'sent'}
            time={time}
            onRetry={ctx.onRetry ? () => ctx.onRetry!(m) : undefined}
          />
        ) : (
          <DeliveryLine state="theirs" time={time} />
        )
      }
    />
  );
};

const system: Renderer = (m, ctx) => {
  const line = systemText(m, ctx);
  if (!line) return null;
  const note =
    m.system_event?.type === 'enquiry_declined' && ctx.declineNote ? ctx.declineNote : null;
  return (
    <>
      <SystemLine text={line} />
      {note ? (
        <SystemLine
          text={ctx.viewer === 'homeowner' ? SYSTEM.note(ctx.counterpartFirst, note) : `"${note}"`}
        />
      ) : null}
    </>
  );
};

const callLink: Renderer = (m, ctx) => {
  if (!m.call_link) return text({ ...m, kind: 'text', body: null, hidden: true }, ctx);
  const mine = m.sender === 'me';
  const url = m.call_link.url;
  return (
    <CallLinkCard
      url={url}
      mine={mine}
      time={formatTime(m.created_at)}
      delivery={mine ? (ctx.delivery ?? 'sent') : 'sent'}
      replaced={m.call_link.replaced}
      closed={ctx.readOnly}
      offline={ctx.offline}
      counterpartFirst={ctx.counterpartFirst}
      canEdit={mine && ctx.latestOwnCallLinkId === m.id}
      onJoin={() => ctx.onJoin?.(url)}
      onCopy={() => ctx.onCopyLink?.(url)}
      onEdit={() => ctx.onEditLink?.(url)}
      onRetry={() => ctx.onRetry?.(m)}
    />
  );
};

const board: Renderer = (m, ctx) => {
  const card = m.card;
  if (!card) return <SystemLine text={BUBBLE.unknown} />;
  const mine = m.sender === 'me';
  const revoked = card.state === 'revoked';
  return (
    <BoardMessageCard
      boardName={card.title}
      itemCount={card.item_count}
      roomLabel={card.room_type ? ROOM_LABEL[card.room_type] : null}
      cover={card.cover ? [card.cover.url] : []}
      state={
        revoked
          ? 'no_longer_shared'
          : !mine
            ? 'received'
            : ctx.delivery && ctx.delivery !== 'sent'
              ? 'sending'
              : 'sent'
      }
      from={mine ? undefined : ctx.counterpartFirst}
      time={formatTime(m.created_at)}
      onOpen={revoked || !ctx.onOpenBoard ? undefined : () => ctx.onOpenBoard!(card, mine)}
    />
  );
};

/** TB-3 (D-TB-30): a design brief the homeowner shared, read from its frozen snapshot. */
const brief: Renderer = (m, ctx) => {
  if (!m.brief && !m.hidden) return <SystemLine text={BUBBLE.unknown} />;
  return (
    <BriefMessageCard
      brief={m.brief!}
      mine={m.sender === 'me'}
      time={formatTime(m.created_at)}
      hidden={m.hidden || !m.brief}
      onLongPress={ctx.onLongPress ? () => ctx.onLongPress!(m) : undefined}
    />
  );
};

/** TB-11 (D-TB-104): a professional's document, read from its frozen snapshot. */
const document: Renderer = (m, ctx) => {
  if (!m.document && !m.hidden) return <SystemLine text={BUBBLE.unknown} />;
  return (
    <DocumentMessageCard
      doc={m.document!}
      mine={m.sender === 'me'}
      time={formatTime(m.created_at)}
      hidden={m.hidden || !m.document}
      onLongPress={ctx.onLongPress ? () => ctx.onLongPress!(m) : undefined}
    />
  );
};

/**
 * PR-1 (PR1.3, D-PR1-05): a change to a project record, read from its card. A card Tatva wrote has no
 * sender; it sits on the left like the other side's.
 */
const projectEvent: Renderer = (m, ctx) => {
  if (!m.project_event && !m.hidden) {
    return m.body ? text({ ...m, kind: 'text' }, ctx) : <SystemLine text={BUBBLE.unknown} />;
  }
  return (
    <ProjectEventCard
      card={m.project_event!}
      viewer={ctx.viewer}
      mine={m.sender === 'me'}
      counterpartFirst={ctx.counterpartFirst}
      time={formatTime(m.created_at)}
      hidden={m.hidden || !m.project_event}
      hiddenText={BUBBLE.hidden}
      onOpen={(href) => ctx.onOpenProject?.(href)}
    />
  );
};

/** P2.5 (087): parts of a home project shared with the enquiry, read from the card's snapshot. */
const projectShare: Renderer = (m, ctx) => {
  if (!m.project_share && !m.hidden) {
    return m.body ? text({ ...m, kind: 'text' }, ctx) : <SystemLine text={BUBBLE.unknown} />;
  }
  if (m.hidden || !m.project_share) return <SystemLine text={BUBBLE.hidden} />;
  const card = m.project_share;
  return (
    <ProjectShareCard
      card={card}
      mine={m.sender === 'me'}
      counterpartFirst={ctx.counterpartFirst}
      time={formatTime(m.created_at)}
      onOpen={ctx.onOpenProjectShare ? () => ctx.onOpenProjectShare!(card.share_id) : undefined}
    />
  );
};

/**
 * The message renderer registry (P9.10-5, D-P9-37): one renderer per `kind`. Amendment A cards
 * (board, brief, document, product, order) register here in their own phases; an unknown kind
 * renders a safe neutral line instead of failing, so an older app never breaks on a newer server.
 */
export const MESSAGE_RENDERERS: Record<string, Renderer> = {
  text,
  system,
  call_link: callLink,
  board,
  brief,
  document,
  project_event: projectEvent,
  project_share: projectShare,
};

export function renderMessage(message: Message, ctx: RenderContext): ReactNode {
  const renderer = MESSAGE_RENDERERS[message.kind];
  if (renderer) return renderer(message, ctx);
  return <SystemLine text={BUBBLE.unknown} />;
}
