import { describe, expect, it } from 'vitest';
import { commitOf } from './platform.controller';

/** MVP-T11: which commit id GET /version shows. */
describe('commitOf', () => {
  const sha = '0123456789abcdef0123456789abcdef01234567';

  it('prefers GIT_COMMIT_SHA over the Railway variable', () => {
    expect(commitOf({ GIT_COMMIT_SHA: sha, RAILWAY_GIT_COMMIT_SHA: 'abcdef1' })).toBe(sha);
  });

  it('falls back to RAILWAY_GIT_COMMIT_SHA, trimmed and lowercased', () => {
    expect(commitOf({ RAILWAY_GIT_COMMIT_SHA: ` ${sha.toUpperCase()} ` })).toBe(sha);
  });

  it('is null when neither is set', () => {
    expect(commitOf({})).toBeNull();
  });

  it('never echoes a value that is not a 7 to 40 character hex id', () => {
    expect(commitOf({ GIT_COMMIT_SHA: 'main' })).toBeNull();
    expect(commitOf({ GIT_COMMIT_SHA: 'abc12' })).toBeNull();
    expect(commitOf({ GIT_COMMIT_SHA: `${sha}00` })).toBeNull();
    expect(commitOf({ GIT_COMMIT_SHA: 'postgres://user:secret@host/db' })).toBeNull();
  });
});
