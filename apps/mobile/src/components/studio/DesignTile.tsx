import type { StudioDesign } from '@tatva/contracts';
import { tileUri } from '@/lib/ideas';
import { IdeaTile } from '../canvas/IdeaTile';
import type { MasonryItem } from '../canvas/MasonryGrid';
import { shortName } from '../ideas/shortName';
import { STUDIO } from './copy';

/**
 * One Studio design as a masonry item (the ST-01 tile, D-TC-09): the photo with the design title
 * as its caption, the maker's short name, the "Sample" tag for seed designs, and the spoken name
 * "{title}, by {maker}" with ", sample" for a seed design. Used by ST-01, ST-02 related, the one
 * Canvas feed and ST-03, so a design looks and reads the same everywhere.
 */
export function designItem(
  d: StudioDesign,
  opts: { onPress: () => void; onSave?: () => void; saved: boolean },
): MasonryItem {
  const img = d.idea.image;
  const maker = shortName(d.idea.professional.display_name);
  const seed = d.is_seed || d.idea.is_sample;
  return {
    id: d.id,
    aspect: img.width && img.height ? img.width / img.height : 1,
    render: ({ width }) => (
      <IdeaTile
        image={{
          uri: tileUri(img),
          width: img.width ?? 4,
          height: img.height ?? 3,
          placeholderHash: img.placeholder_hash,
        }}
        room={d.title}
        professional={maker}
        sample={seed}
        name={STUDIO.tileLabel(d.title, maker, seed)}
        width={width}
        onPress={opts.onPress}
        onSave={opts.onSave}
        saved={opts.saved}
      />
    ),
  };
}
