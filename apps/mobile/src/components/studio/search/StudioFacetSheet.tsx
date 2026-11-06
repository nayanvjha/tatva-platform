import type { FacetBasis, StudioFacets } from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Button } from '../../Button';
import { FilterChips } from '../../canvas/FilterChips';
import { BottomSheet } from '../../Overlays';
import { Text } from '../../Text';
import { STUDIO } from '../copy';

export type FacetKind = StudioFacets['groups'][number]['kind'];
export type FacetPick = Record<FacetKind, string[]>;

const BASES: readonly FacetBasis[] = ['tagged', 'mentioned', 'measured'];

/**
 * StudioFacetSheet (ST-03, TC-4b, D-TC-69): the Material and Colour groups from
 * `GET /studio/facets`, in the Ideas filter sheet pattern. The screen draws it only when that route
 * answered (404 while `features.studio_facets` is off), and only the groups the server sent: an
 * empty group is omitted by the server. Inside a group the options are split by where they come
 * from, each part under its own label, so a colour measured from the photo never reads as a tag
 * someone confirmed ("Measured from the photo", "Mentioned in the description").
 */
export function StudioFacetSheet({
  visible,
  facets,
  picked,
  onApply,
  onClose,
}: {
  visible: boolean;
  facets: StudioFacets;
  /** The facet chips in the search now, by group. */
  picked: FacetPick;
  onApply: (next: FacetPick) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<FacetPick>(picked);
  const [shownFor, setShownFor] = useState<boolean>(false);
  // Each opening starts from the search's own chips (set during render, not in an effect).
  if (visible !== shownFor) {
    setShownFor(visible);
    if (visible) setDraft(picked);
  }
  const toggle = (kind: FacetKind, slug: string) =>
    setDraft((d) => ({
      ...d,
      [kind]: d[kind].includes(slug) ? d[kind].filter((v) => v !== slug) : [...d[kind], slug],
    }));
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={STUDIO.facets}
      footer={<Button label={STUDIO.facetApply} onPress={() => onApply(draft)} />}
    >
      <View style={s.sheet}>
        {facets.groups.map((g) => (
          <View key={g.kind} style={s.group}>
            <Text variant="title3" accessibilityRole="header">
              {STUDIO.facetGroup[g.kind]}
            </Text>
            {BASES.map((basis) => {
              const options = g.options.filter((o) => o.basis === basis);
              if (options.length === 0) return null;
              const label = `${STUDIO.facetGroup[g.kind]}, ${STUDIO.facetBasis[basis]}`;
              return (
                <View key={basis} style={s.part}>
                  <Text variant="caption" tone="tertiary">
                    {STUDIO.facetBasis[basis]}
                  </Text>
                  <FilterChips
                    variant="search"
                    wrap
                    group={label}
                    chips={options.map((o) => ({ id: o.slug, label: o.label }))}
                    selected={draft[g.kind]}
                    onToggle={(slug) => toggle(g.kind, slug)}
                  />
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  sheet: { gap: space[20] },
  group: { gap: space[12] },
  part: { gap: space[8] },
});
