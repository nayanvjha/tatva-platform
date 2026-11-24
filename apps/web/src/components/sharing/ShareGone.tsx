import { NotAvailable } from '@/components/states/NotAvailable';
import { ROOM_SHARE_COPY as C } from './share-copy';
import { ShareOpened } from './ShareOpened';

/**
 * G-03 (section 9): a revoked, expired, unknown or malformed share link. The same words as the
 * shared room page's own "gone" state (spec 002 section 3.5), so a link cannot be used to learn that
 * a private item exists. The page answers 404 (never 403): it is rendered from `notFound()`.
 */
export function ShareGone() {
  return (
    <>
      <ShareOpened result="gone" />
      <NotAvailable title={C.gone} code="NOT_FOUND" action={<a href="/">{C.make_own}</a>}>
        {C.gone_help}
      </NotAvailable>
    </>
  );
}
