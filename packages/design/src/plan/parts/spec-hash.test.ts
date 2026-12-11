import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildPartSpec } from './commands';
import { FINISH_TABLE_VERSION, finishTableFingerprint, specHash } from './spec-hash';

// AHS-P02.5: specHash changes with each of its four inputs; the finish table is pinned.

const spec = () =>
  buildPartSpec('table', { overall_width: 1200, overall_depth: 600, table_height: 750 }).spec;

describe('specHash', () => {
  it('is a stable sha256 hex for the same spec', async () => {
    const a = await specHash(spec());
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(await specHash(spec())).toBe(a);
  });
  it('changes with the spec', async () => {
    const other = buildPartSpec('table', {
      overall_width: 1201,
      overall_depth: 600,
      table_height: 750,
    }).spec;
    expect(await specHash(other)).not.toBe(await specHash(spec()));
  });
  it('changes with the family version', async () => {
    expect(await specHash({ ...spec(), family_version: 'table@2' })).not.toBe(
      await specHash(spec()),
    );
  });
  it('changes with the compiler version', async () => {
    expect(await specHash(spec(), { compiler_version: 'parts-compiler@2' })).not.toBe(
      await specHash(spec()),
    );
  });
  it('changes with the finish table version', async () => {
    expect(await specHash(spec(), { finish_table_version: 'code-finishes@2' })).not.toBe(
      await specHash(spec()),
    );
  });
  it('the finish table fingerprint is pinned to its version (bump both together)', () => {
    expect(FINISH_TABLE_VERSION).toBe('code-finishes@1');
    // A changed CODE_FINISHES list fails here: bump FINISH_TABLE_VERSION, then this pin.
    expect(createHash('sha256').update(finishTableFingerprint()).digest('hex')).toBe(
      '6579efb34f2a09f6534daf46c92eb1f99a1069bc9d8b5bd420c7bd7e9de55175',
    );
  });
});
