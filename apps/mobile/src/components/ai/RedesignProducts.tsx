import {
  MATCH_LABEL_NOTE,
  MATCH_LABEL_TEXT,
  REDESIGN_PRODUCTS_MAX,
  REDESIGN_REASON_TEXT,
  REDESIGN_ROOM_LABEL,
  RedesignRoom,
  type CatalogueCard,
  type ProductMatchLabel,
  type RedesignProducts,
  type RedesignShortlist,
} from '@tatva/contracts';
import { Box, CircleCheck, Hammer, Sparkles, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { FilterChip } from '@/components/Display';
import { Banner, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { redesignApi, type ShortlistParams } from '@/lib/redesign';
import { color, radius, size, space } from '@/theme';
import { PRODUCTS } from './redesign-copy';

const LABEL_ICON: Record<ProductMatchLabel, LucideIcon> = {
  exact: CircleCheck,
  similar: Box,
  approximation: Sparkles,
  concept: Hammer,
};

/** `MatchLabel` (spec 2.1): icon plus text, never colour alone; words from the contracts only. */
export function MatchLabel({ label }: { label: ProductMatchLabel }) {
  const Icon = LABEL_ICON[label];
  return (
    <View style={s.label} accessibilityLabel={MATCH_LABEL_TEXT[label]}>
      <Icon size={size.iconSm} color={color.textSecondary} />
      <Text variant="caption" tone="secondary">
        {MATCH_LABEL_TEXT[label]}
      </Text>
    </View>
  );
}

function ProductRow({
  card,
  trailing,
  lines,
}: {
  card: CatalogueCard;
  trailing?: React.ReactNode;
  lines?: string[];
}) {
  return (
    <View style={s.row}>
      {card.cover ? (
        <Image
          source={{ uri: card.cover.image.url }}
          accessibilityLabel={card.cover.image.alt}
          style={s.photo}
        />
      ) : (
        <View style={[s.photo, s.photoEmpty]} />
      )}
      <View style={s.rowText}>
        <Text variant="body" numberOfLines={2}>
          {card.name}
        </Text>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {PRODUCTS.by(card.brand)}
        </Text>
        {(lines ?? []).map((l) => (
          <Text key={l} variant="caption" tone="tertiary">
            {l}
          </Text>
        ))}
      </View>
      {trailing}
    </View>
  );
}

/**
 * EC-R-05b: the products the AI will use, loaded for the room, style and change chosen above.
 * Keep, swap and remove: tap to use or stop using (up to three). A category with no product says
 * the AI will draw that item. Shown only while `product_matching` is on.
 */
export function ProductShortlist({
  params,
  chosen,
  onChange,
  room,
  onRoom,
}: {
  params: ShortlistParams;
  chosen: string[];
  onChange: (ids: string[]) => void;
  room: RedesignRoom | null;
  onRoom: (r: RedesignRoom) => void;
}) {
  const key = JSON.stringify(params);
  // The answer is kept with the choices it was for, so changed choices read as loading again.
  const [answer, setAnswer] = useState<{
    key: string;
    list: RedesignShortlist | null;
    failed: boolean;
  } | null>(null);
  const list = answer?.key === key ? answer.list : null;
  const failed = answer?.key === key && answer.failed;

  useEffect(() => {
    let active = true;
    redesignApi
      .shortlist(params)
      .then((r) => {
        if (!active) return;
        setAnswer({ key, list: r, failed: false });
        // Products no longer offered for these choices stop being used.
        const offered = new Set(r.categories.flatMap((c) => c.products.map((p) => p.card.id)));
        if (chosen.some((id) => !offered.has(id))) onChange(chosen.filter((id) => offered.has(id)));
      })
      .catch(() => active && setAnswer({ key, list: null, failed: true }));
    return () => {
      active = false;
    };
    // `params` is compared by value through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const toggle = (id: string) =>
    onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const full = chosen.length >= REDESIGN_PRODUCTS_MAX;

  return (
    <View style={s.section}>
      <Text variant="label">{PRODUCTS.section}</Text>
      <Text variant="small" tone="secondary">
        {PRODUCTS.sectionSub(REDESIGN_PRODUCTS_MAX)}
      </Text>
      {failed ? <Banner tone="neutral" title={PRODUCTS.failed} /> : null}
      {!failed && list === null ? <Skeleton lines={2} /> : null}
      {list && (list.room_needed || room) ? (
        <View style={s.section}>
          <Text variant="small">{PRODUCTS.pickRoom}</Text>
          <View style={s.chips}>
            {RedesignRoom.options.map((r) => (
              <FilterChip
                key={r}
                label={REDESIGN_ROOM_LABEL[r]}
                selected={(room ?? list.room) === r}
                onPress={() => onRoom(r)}
                single
              />
            ))}
          </View>
        </View>
      ) : null}
      {list && !list.room_needed && list.categories.length === 0 ? (
        <Text variant="small" tone="secondary">
          {PRODUCTS.noCategories}
        </Text>
      ) : null}
      {full ? (
        <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite">
          {PRODUCTS.full(REDESIGN_PRODUCTS_MAX)}
        </Text>
      ) : null}
      {list?.categories.map((c) => (
        <View key={c.category} style={s.group}>
          <Text variant="small">{c.label}</Text>
          {c.products.length === 0 ? (
            <Text variant="caption" tone="secondary">
              {`${PRODUCTS.none(c.label)} ${
                c.without_product === 'concept' ? PRODUCTS.willConcept : PRODUCTS.willDraw
              }`}
            </Text>
          ) : (
            c.products.map((p) => {
              const on = chosen.includes(p.card.id);
              return (
                <Pressable
                  key={p.card.id}
                  onPress={() => (on || !full ? toggle(p.card.id) : undefined)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: !on && full }}
                  accessibilityLabel={on ? PRODUCTS.remove(p.card.name) : PRODUCTS.add(p.card.name)}
                  style={[s.pick, on && s.pickOn]}
                >
                  <ProductRow
                    card={p.card}
                    lines={[
                      ...p.reasons.map((r) => REDESIGN_REASON_TEXT[r]),
                      ...(p.usable_in_image ? [] : [PRODUCTS.photoOnly]),
                    ]}
                    trailing={
                      <Text variant="caption" tone={on ? 'primary' : 'secondary'}>
                        {on ? PRODUCTS.using : PRODUCTS.use}
                      </Text>
                    }
                  />
                </Pressable>
              );
            })
          )}
        </View>
      ))}
    </View>
  );
}

/**
 * EC-R-09 "Products in this design": every item with one of the four labels. Real records show
 * their photo, name and brand; an AI approximation or a concept shows no product, brand or price.
 * Prices are not shown (D-EC-0601), so there is no total; the unpriced count says so.
 */
export function DesignProducts({ runId }: { runId: string }) {
  const [data, setData] = useState<RedesignProducts | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    redesignApi
      .products(runId)
      .then((r) => active && setData(r))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [runId]);

  return (
    <TaskScreen title={PRODUCTS.title} lede={PRODUCTS.lede}>
      {failed ? <Banner tone="neutral" title={PRODUCTS.empty} /> : null}
      {!failed && data === null ? <Skeleton lines={3} /> : null}
      {data && data.lines.length === 0 ? (
        <Text variant="body" tone="secondary">
          {PRODUCTS.empty}
        </Text>
      ) : null}
      {data?.lines.map((l, i) => (
        <View key={`${l.category}-${l.product?.id ?? l.label}-${i}`} style={s.group}>
          <View style={s.lineHead}>
            <Text variant="small">{l.category_label}</Text>
            <MatchLabel label={l.label} />
          </View>
          {l.product ? (
            <ProductRow card={l.product} lines={[PRODUCTS.priceLine, l.note]} />
          ) : (
            <Text variant="caption" tone="secondary">
              {MATCH_LABEL_NOTE[l.label]}
            </Text>
          )}
        </View>
      ))}
      {data && data.unpriced_lines > 0 ? (
        <Text variant="small" tone="secondary">
          {PRODUCTS.noTotal(data.unpriced_lines)}
        </Text>
      ) : null}
      {data && data.no_longer_listed > 0 ? (
        <Text variant="caption" tone="tertiary">
          {PRODUCTS.gone(data.no_longer_listed)}
        </Text>
      ) : null}
    </TaskScreen>
  );
}

const s = StyleSheet.create({
  section: { gap: space[8] },
  group: { gap: space[4] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  label: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  lineHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  rowText: { flex: 1, gap: space[2] },
  photo: { width: space[64], height: space[64], borderRadius: radius.tile },
  photoEmpty: { backgroundColor: color.bgSunken },
  pick: {
    minHeight: size.target,
    padding: space[8],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  pickOn: { borderColor: color.actionPrimary, backgroundColor: color.surfaceSelected },
});
