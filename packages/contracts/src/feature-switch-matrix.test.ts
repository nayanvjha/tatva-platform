import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEATURE_FLAG_BY_ID, FEATURE_FLAGS } from './feature-flags';

/**
 * MVP-T43: docs/feature-switches.json lists every registry switch once, in registry order, and its
 * intended states obey the registry's own rules, so the matrix can never ask for a state the
 * resolver would not give.
 */
type Row = { id: string; staging: 'on' | 'off'; production: 'on' | 'off'; own_switch: boolean };
const matrix = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'docs', 'feature-switches.json'), 'utf8'),
) as { status: string; switches: Row[] };
const byId = new Map(matrix.switches.map((s) => [s.id, s]));

describe('feature switch matrix (MVP-T43)', () => {
  it('lists every registry switch exactly once, in registry order, and nothing else', () => {
    expect(matrix.switches.map((s) => s.id)).toEqual(FEATURE_FLAGS.map((d) => d.id));
    expect(matrix.status).toBe('proposed');
  });

  it('marks own_switch exactly where the registry has a stored switch', () => {
    for (const d of FEATURE_FLAGS) {
      expect({ id: d.id, own: byId.get(d.id)!.own_switch }).toEqual({
        id: d.id,
        own: d.backing.length > 0,
      });
    }
  });

  for (const env of ['staging', 'production'] as const) {
    it(`${env}: off when not built, a follower matches its leader, nothing on whose need is off`, () => {
      for (const s of matrix.switches) {
        const def = FEATURE_FLAG_BY_ID.get(s.id as never)!;
        if (!def.built) expect({ id: s.id, state: s[env] }).toEqual({ id: s.id, state: 'off' });
        if (def.follows) {
          expect({ id: s.id, state: s[env] }).toEqual({
            id: s.id,
            state: byId.get(def.follows)![env],
          });
        }
        if (s[env] === 'on') {
          for (const r of def.requires ?? []) {
            expect({ id: s.id, needs: r, state: byId.get(r)![env] }).toEqual({
              id: s.id,
              needs: r,
              state: 'on',
            });
          }
        }
      }
    });
  }
});
