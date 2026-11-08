import type { CorpusFixture } from './define';
import ang17 from './fixtures/ang-17';
import ang30 from './fixtures/ang-30';
import ang45 from './fixtures/ang-45';
import ang60 from './fixtures/ang-60';
import angBay from './fixtures/ang-bay';
import angHexagon from './fixtures/ang-hexagon';
import bug01OpeningsOrder from './fixtures/bug-01-openings-order';
import bug02OverlapCuts from './fixtures/bug-02-overlap-cuts';
import bug02bOverlapFan from './fixtures/bug-02b-overlap-fan';
import bug03SharedLabel from './fixtures/bug-03-shared-label';
import bug04SliverTranslation from './fixtures/bug-04-sliver-translation';
import bug05ChainedTolerance from './fixtures/bug-05-chained-tolerance';
import bug06OutOfSheet from './fixtures/bug-06-out-of-sheet';
import court01 from './fixtures/court-01';
import court02Labelled from './fixtures/court-02-labelled';
import court03TwoHoles from './fixtures/court-03-two-holes';
import door01TooWide from './fixtures/door-01-too-wide';
import door02AtEnd from './fixtures/door-02-at-end';
import door03Overlap from './fixtures/door-03-overlap';
import door04Narrow from './fixtures/door-04-narrow';
import gen1bA from './fixtures/gen-1b-a';
import gen1bB from './fixtures/gen-1b-b';
import gen1bC from './fixtures/gen-1b-c';
import gen2bA from './fixtures/gen-2b-a';
import gen2bB from './fixtures/gen-2b-b';
import gen2bC from './fixtures/gen-2b-c';
import gen3bA from './fixtures/gen-3b-a';
import gen3bB from './fixtures/gen-3b-b';
import gen3bC from './fixtures/gen-3b-c';
import gen4bA from './fixtures/gen-4b-a';
import gen4bB from './fixtures/gen-4b-b';
import gen4bC from './fixtures/gen-4b-c';
import genV2LPlot from './fixtures/gen-v2-2b-l-plot';
import genV2Rect from './fixtures/gen-v2-3b-rect';
import genV2Splayed from './fixtures/gen-v2-3b-splayed';
import island01Wardrobe from './fixtures/island-01-wardrobe';
import island02FreeWall from './fixtures/island-02-free-wall';
import island03Diamond from './fixtures/island-03-diamond';
import l01 from './fixtures/l-01';
import l02Split from './fixtures/l-02-split';
import limit01WallsRoomsOpenings from './fixtures/limit-01-walls-rooms-openings';
import limit02Nodes from './fixtures/limit-02-nodes';
import np013mm from './fixtures/np-01-3mm';
import np021mm from './fixtures/np-02-1mm';
import np03Drift from './fixtures/np-03-drift';
import np04Wedge from './fixtures/np-04-wedge';
import open01ThreeSides from './fixtures/open-01-three-sides';
import open02Gap from './fixtures/open-02-gap';
import open03LabelOutside from './fixtures/open-03-label-outside';
import ov01Doubled from './fixtures/ov-01-doubled';
import ov02Partial from './fixtures/ov-02-partial';
import ov03Contained from './fixtures/ov-03-contained';
import plot01Overflow from './fixtures/plot-01-overflow';
import plot02Inside from './fixtures/plot-02-inside';
import plot03Edge from './fixtures/plot-03-edge';
import rect01Single from './fixtures/rect-01-single';
import rect02Split from './fixtures/rect-02-split';
import rect03Strip from './fixtures/rect-03-strip';
import rect04DoorOut from './fixtures/rect-04-door-out';
import rect05TooSmall from './fixtures/rect-05-too-small';
import rect06Negative from './fixtures/rect-06-negative';
import t01 from './fixtures/t-01';
import tj01Grid from './fixtures/tj-01-grid';
import tj02Comb from './fixtures/tj-02-comb';
import tj03Cross from './fixtures/tj-03-cross';
import tol011mmShort from './fixtures/tol-01-1mm-short';
import tol022mmShort from './fixtures/tol-02-2mm-short';
import tol033mmShort from './fixtures/tol-03-3mm-short';
import tol04Overshoot from './fixtures/tol-04-overshoot';
import tol05Corner2mm from './fixtures/tol-05-corner-2mm';
import tol06Corner3mm from './fixtures/tol-06-corner-3mm';
import trap01 from './fixtures/trap-01';
import trap02Right from './fixtures/trap-02-right';
import tri01Right from './fixtures/tri-01-right';
import tri02Obtuse from './fixtures/tri-02-obtuse';
import u01 from './fixtures/u-01';
import unreach01 from './fixtures/unreach-01';
import unreach02Chain from './fixtures/unreach-02-chain';
import vastu01On from './fixtures/vastu-01-on';
import vastu02NoFacing from './fixtures/vastu-02-no-facing';
import vastu03Off from './fixtures/vastu-03-off';

export { CORPUS_CATEGORIES, type CorpusCategory, type CorpusFixture } from './define';

/** Every corpus fixture (DS-016 sub-task 7). Add a new file's import here. */
export const CORPUS: readonly CorpusFixture[] = [
  ang17,
  ang30,
  ang45,
  ang60,
  angBay,
  angHexagon,
  bug01OpeningsOrder,
  bug02OverlapCuts,
  bug02bOverlapFan,
  bug03SharedLabel,
  bug04SliverTranslation,
  bug05ChainedTolerance,
  bug06OutOfSheet,
  court01,
  court02Labelled,
  court03TwoHoles,
  door01TooWide,
  door02AtEnd,
  door03Overlap,
  door04Narrow,
  gen1bA,
  gen1bB,
  gen1bC,
  gen2bA,
  gen2bB,
  gen2bC,
  gen3bA,
  gen3bB,
  gen3bC,
  gen4bA,
  gen4bB,
  gen4bC,
  genV2Rect,
  genV2Splayed,
  genV2LPlot,
  island01Wardrobe,
  island02FreeWall,
  island03Diamond,
  l01,
  l02Split,
  limit01WallsRoomsOpenings,
  limit02Nodes,
  np013mm,
  np021mm,
  np03Drift,
  np04Wedge,
  open01ThreeSides,
  open02Gap,
  open03LabelOutside,
  ov01Doubled,
  ov02Partial,
  ov03Contained,
  plot01Overflow,
  plot02Inside,
  plot03Edge,
  rect01Single,
  rect02Split,
  rect03Strip,
  rect04DoorOut,
  rect05TooSmall,
  rect06Negative,
  t01,
  tj01Grid,
  tj02Comb,
  tj03Cross,
  tol011mmShort,
  tol022mmShort,
  tol033mmShort,
  tol04Overshoot,
  tol05Corner2mm,
  tol06Corner3mm,
  trap01,
  trap02Right,
  tri01Right,
  tri02Obtuse,
  u01,
  unreach01,
  unreach02Chain,
  vastu01On,
  vastu02NoFacing,
  vastu03Off,
];
