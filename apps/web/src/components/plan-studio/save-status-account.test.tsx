// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { accountSaveText, SYNC_COPY } from './account/account-sync';
import { CONFLICT_COPY } from './account/ConflictDialog';
import { SIMPLE_SAVE_TEXT } from './SimpleTopBar';

/** BF-081 item 5: the save status words when signed in, and BF-080's words kept when signed out. */
describe('save status words with an account', () => {
  it('says "Saved to your account", "Saving" and the offline words', () => {
    expect(accountSaveText({ kind: 'saved', at: '2026-11-16T10:00:00.000Z' })).toBe(
      'Saved to your account',
    );
    expect(accountSaveText({ kind: 'idle' })).toBe('Saved to your account');
    expect(accountSaveText({ kind: 'saving' })).toBe('Saving');
    expect(accountSaveText({ kind: 'waiting' })).toBe('Saving');
    expect(accountSaveText({ kind: 'offline' })).toBe(
      'Not saved yet. It will save when you are back online.',
    );
  });

  it('a conflict offers the two worded choices', () => {
    expect(accountSaveText({ kind: 'conflict', current_version: 4 })).toBe(SYNC_COPY.conflict);
    expect(CONFLICT_COPY.keep).toBe('Keep my changes as a new version');
    expect(CONFLICT_COPY.take).toBe('Use the other version');
  });

  it('signed-out Simple mode keeps BF-080 words', () => {
    expect(SIMPLE_SAVE_TEXT.saved).toBe('Saved on this device only');
    expect(SIMPLE_SAVE_TEXT.saving).toBe('Saving');
  });

  it('never says "Tatva AI"', () => {
    for (const s of [...Object.values(SYNC_COPY), ...Object.values(CONFLICT_COPY)])
      expect(s).not.toMatch(/\bAI\b/);
  });
});
