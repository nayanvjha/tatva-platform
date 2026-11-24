import { MEMBER_SESSION_COOKIE } from '@tatva/contracts';
import { MEMBER_SHELL_PATHS } from './member-paths';

/**
 * G-03 task 7: whether a path belongs to the member shell, and where a signed-out visitor goes.
 * The shell exists only with `features.web_member_shell` on and `WEB_MEMBER_SIGNIN=on`; it needs the
 * member session cookie (the API checks the session itself on every read).
 */
export function isMemberShellPath(pathname: string): boolean {
  const p = pathname.split('?')[0] ?? '';
  return MEMBER_SHELL_PATHS.some((m) => p === m || p.startsWith(`${m}/`));
}

export function hasMemberSession(cookieHeader: string): boolean {
  return cookieHeader.split(';').some((c) => c.trim().startsWith(`${MEMBER_SESSION_COOKIE}=`));
}

/** `/sign-in?next=` with the page the person asked for (a same-site path only). */
export function signInFor(path: string): string {
  const safe = path.startsWith('/') && !path.startsWith('//') ? path : '/home';
  return `/sign-in?next=${encodeURIComponent(safe)}`;
}
