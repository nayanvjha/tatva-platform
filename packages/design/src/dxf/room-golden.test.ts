import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sceneToDxf } from '../export-dxf';
import { ROOM_GOLDEN_FIXTURES } from './__fixtures__/room-scenes';

/**
 * DS-062 step 1: the room designer's DXF frozen byte for byte. Since W1.05 the default is R2000;
 * these are the R12 bytes, which `{ version: 'R12' }` must keep exactly (AC-03). The `.dxf` files under
 * `__fixtures__/` were written by the TB-10 writer before the shared writer existed, and the
 * room output (served by `GET /design/projects/:id/export`) must not change. They are plain files,
 * not snapshots, so `vitest -u` cannot rewrite them by accident.
 */
describe('room DXF golden bytes (DS-062)', () => {
  for (const f of ROOM_GOLDEN_FIXTURES) {
    it(`${f.name} is byte-identical to the TB-10 output`, () => {
      const golden = readFileSync(join(__dirname, '__fixtures__', `room-${f.name}.dxf`), 'utf8');
      expect(sceneToDxf(f.scene(), { version: 'R12' })).toBe(golden);
    });
  }
});
