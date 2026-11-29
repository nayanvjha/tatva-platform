import { DS } from './copy';

/** W1.05: the phone export sheet's DXF hint names the version and millimetres, in the same words
 * as the web export dialog ("DXF 2000"), because the server now writes DXF 2000 with the
 * millimetre header by default. The sheet itself is walked in `lib/design-tb10-screens.test.tsx`. */
describe('export sheet DXF hint (W1.05)', () => {
  it('names DXF 2000 and millimetres', () => {
    expect(DS.exportDxfHint).toMatch(/^DXF 2000, millimetres\. /);
    expect(DS.exportDxfHint).not.toMatch(/—/);
  });
});
