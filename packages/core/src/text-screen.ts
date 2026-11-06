import { containsPhoneNumber } from './phone-in-text';

/**
 * The server-side free-text screen for community text (Track C Part 6a, D-TC-92; conventions 3.3):
 * a board description, and later captions, comments and bios. A phone number (the MSG-015 rule in
 * `phone-in-text.ts`) or a link holds the text with `BLOCKED_TEXT`; the caller never echoes it.
 *
 * Links: a scheme (`http://`, `https://`), a `www.` address, or a known short-link host followed by
 * a slash. Every pattern is bounded (no open-ended repetition), so a long text cannot make the check
 * slow.
 */
const SCHEME = /\bhttps?:\/\//i;
const WWW = /\bwww\.[a-z0-9-]{1,63}\./i;
const SHORTENERS = [
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'buff.ly',
  'rb.gy',
  'cutt.ly',
  't.ly',
  'shorturl.at',
  'tiny.cc',
  'wa.me',
] as const;
const SHORT = new RegExp(
  `(?:^|[^a-z0-9.-])(?:${SHORTENERS.map((h) => h.replace(/\./g, '\\.')).join('|')})\\/`,
  'i',
);

export type TextScreenHit = 'phone' | 'link';

export function containsLink(text: string): boolean {
  return SCHEME.test(text) || WWW.test(text) || SHORT.test(text);
}

/** The first reason the text is held, or null when it may be stored. */
export function screenText(text: string): TextScreenHit | null {
  if (containsPhoneNumber(text)) return 'phone';
  if (containsLink(text)) return 'link';
  return null;
}
