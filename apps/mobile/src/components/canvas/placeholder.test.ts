import { rgbaToThumbHash } from 'thumbhash';
import { decodeThumbhashToDataUri } from './placeholder';

/** A 4 by 4 warm ivory image, encoded the way the server will (base64 of the hash bytes). */
function fixtureHash(): string {
  const w = 4;
  const h = 4;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    rgba[i * 4] = 230 - (i % 4) * 10;
    rgba[i * 4 + 1] = 220 - Math.floor(i / 4) * 10;
    rgba[i * 4 + 2] = 200;
    rgba[i * 4 + 3] = 255;
  }
  return Buffer.from(rgbaToThumbHash(w, h, rgba)).toString('base64');
}

describe('decodeThumbhashToDataUri', () => {
  it('turns a real hash into a PNG data URI', () => {
    const uri = decodeThumbhashToDataUri(fixtureHash());
    expect(uri).not.toBeNull();
    expect(uri!.startsWith('data:image/png;base64,')).toBe(true);
    expect(uri!.length).toBeGreaterThan(40);
  });

  it('is deterministic for the same hash', () => {
    const h = fixtureHash();
    expect(decodeThumbhashToDataUri(h)).toBe(decodeThumbhashToDataUri(h));
  });

  it.each([null, undefined, '', 'not base64 at all !!!', 'AAAA'])(
    'gives null for missing or undecodable input (%p), so the sunken ground shows',
    (bad) => {
      expect(decodeThumbhashToDataUri(bad as string | null | undefined)).toBeNull();
    },
  );
});
