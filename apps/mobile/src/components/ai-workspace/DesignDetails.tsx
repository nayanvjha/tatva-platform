/*
 * AIA-5: "Design details" for one concept, opened from the result row's More menu. A bottom sheet
 * that loads `GET /workspace/projects/:id/concepts/:outputId/report` (a new route, so installed
 * builds that parse the run strictly are untouched) and shows the idea in one or two sentences,
 * the colours with their hex codes and where each goes, materials and finishes, the lighting
 * layers, what is kept as it is and what is proposed, and practical notes. Everything comes from
 * what the run stored (the design brief, the style library, the room reading); the phone invents
 * nothing and shows no price. Loading, failed (with Try again) and empty states are plain words.
 *
 * RR-7: "Similar products" at the end, from `GET .../concepts/:outputId/products`: real, approved
 * catalogue products that share the concept's style or a material, each marked "Similar product"
 * (never "this exact item"), with its photo, name and brand and a link to its product page. No
 * price, no buying. While it loads, if it fails or when nothing matches, the section is not shown.
 */

import type {
  ConceptDesignReport,
  DesignOutputStatus,
  ConceptSimilarProduct,
  ConceptSimilarProducts,
  DesignReportLine,
} from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { BottomSheet } from '@/components/Overlays';
import type { WsResult } from '@/lib/workspace';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { MaterialSample } from '../materials/MaterialSample';
import { materialSampleFor } from '../materials/material-samples';
import { DesignStatusChip } from './DesignStatusChip';
import { t } from './workspace-copy';
import { WsButton, WsSection, WsText } from './ws-kit';

type Phase =
  { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; report: ConceptDesignReport };

export function DesignDetailsSheet({
  visible,
  onClose,
  load,
  loadProducts,
  onOpenProduct,
  status = null,
}: {
  visible: boolean;
  onClose: () => void;
  /** Loads the report (the screen passes `workspaceApi.conceptReport` for the shown concept). */
  load: (signal: AbortSignal) => Promise<WsResult<ConceptDesignReport>>;
  /** RR-7: loads the similar products (`workspaceApi.conceptProducts`); omitted: no section. */
  loadProducts?: (signal: AbortSignal) => Promise<WsResult<ConceptSimilarProducts>>;
  /** RR-7: opens a product's page (the screen closes this sheet first). */
  onOpenProduct?: (productId: string) => void;
  /** AI3-02: the concept's honest status (a chip above the report); null or absent: no chip. */
  status?: DesignOutputStatus | null;
}) {
  const [products, setProducts] = useState<readonly ConceptSimilarProduct[]>([]);
  useEffect(() => {
    if (!visible || !loadProducts) return;
    const ctl = new AbortController();
    void loadProducts(ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      // Nothing is shown on a failure: the section is an extra, never a placeholder.
      setProducts(r.ok ? r.data.products : []);
    });
    return () => ctl.abort();
  }, [visible, loadProducts]);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setPhase({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!visible) return;
    const ctl = new AbortController();
    void load(ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      setPhase(r.ok ? { kind: 'ready', report: r.data } : { kind: 'failed' });
    });
    return () => ctl.abort();
  }, [visible, load, attempt]);

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t('ws.details.title')} tabletPanel>
      {phase.kind === 'loading' ? (
        <WsText variant="small" tone="secondary" testID="ws-details-loading">
          {t('ws.details.loading')}
        </WsText>
      ) : phase.kind === 'failed' ? (
        <View style={s.gap} testID="ws-details-failed">
          <WsText variant="small" tone="danger">
            {t('ws.details.failed')}
          </WsText>
          <WsButton
            testID="ws-details-retry"
            label={t('ws.details.retry')}
            variant="secondary"
            small
            onPress={retry}
          />
        </View>
      ) : (
        <>
          <DesignStatusChip status={status} testID="ws-details-status" />
          <DesignDetailsBody report={phase.report} />
          <SimilarProducts products={products} onOpen={onOpenProduct} />
        </>
      )}
    </BottomSheet>
  );
}

/** The report itself (no loading), so tests and the web-like preview can render it directly. */
export function DesignDetailsBody({ report }: { report: ConceptDesignReport }) {
  const l = report.lighting;
  const layers = [
    { key: 'ambient', title: t('ws.details.ambient'), lines: l.ambient },
    { key: 'task', title: t('ws.details.task'), lines: l.task },
    { key: 'accent', title: t('ws.details.accent'), lines: l.accent },
  ].filter((x) => x.lines.length > 0);
  return (
    <View style={s.body} testID="ws-details">
      <WsSection title={t('ws.details.summary')}>
        {report.style_name ? (
          <WsText variant="caption" tone="secondary">
            {report.style_name}
          </WsText>
        ) : null}
        <WsText variant="small" testID="ws-details-summary">
          {report.summary}
        </WsText>
      </WsSection>

      {report.palette.length > 0 ? (
        <WsSection title={t('ws.details.palette')}>
          <View style={s.gap}>
            {report.palette.map((p, i) => (
              <View key={`${i}-${p.hex}`} style={s.colour} testID="ws-details-colour">
                <View
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={p.name}
                  style={[s.swatch, { backgroundColor: p.hex }]}
                />
                <View style={s.flex}>
                  <WsText variant="small">{`${cap(p.name)} ${p.hex}`}</WsText>
                  <WsText variant="caption" tone="secondary">
                    {p.suggested ? `${t('ws.details.palette_suggested')}: ${p.use}` : p.use}
                  </WsText>
                  {p.share !== null ? (
                    <WsText variant="caption" tone="secondary">
                      {t('ws.details.palette_share', { share: p.share })}
                    </WsText>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        </WsSection>
      ) : null}

      <WsSection title={t('ws.details.materials')}>
        <Lines lines={report.materials} testID="ws-details-material" samples />
      </WsSection>

      {layers.length > 0 ? (
        <WsSection title={t('ws.details.lighting')}>
          <View style={s.gap}>
            {layers.map((x) => (
              <View key={x.key} testID={`ws-details-light-${x.key}`}>
                <WsText variant="caption" tone="secondary">
                  {x.title}
                </WsText>
                {x.lines.map((line, i) => (
                  <WsText key={`${i}-${line}`} variant="small">
                    {line}
                  </WsText>
                ))}
              </View>
            ))}
          </View>
        </WsSection>
      ) : null}

      <WsSection title={t('ws.details.kept')}>
        <Lines lines={report.kept} testID="ws-details-kept" />
      </WsSection>

      <WsSection title={t('ws.details.changes')}>
        <Lines lines={report.changes} testID="ws-details-change" />
      </WsSection>

      {report.notes.length > 0 ? (
        <WsSection title={t('ws.details.notes')}>
          <View style={s.gap}>
            {report.notes.map((n, i) => (
              <WsText key={`${i}-${n}`} variant="small" testID="ws-details-note">
                {n}
              </WsText>
            ))}
          </View>
        </WsSection>
      ) : null}
    </View>
  );
}

/**
 * RR-7: the similar real products, or nothing at all when there are none. Each says "Similar
 * product" and why (same style, same material); a tap opens the product page.
 */
export function SimilarProducts({
  products,
  onOpen,
}: {
  products: readonly ConceptSimilarProduct[];
  onOpen?: (productId: string) => void;
}) {
  if (products.length === 0) return null;
  return (
    <View style={s.similar} testID="ws-details-similar">
      <WsSection title={t('ws.details.similar_title')}>
        <WsText variant="caption" tone="secondary">
          {t('ws.details.similar_hint')}
        </WsText>
        <View style={s.gap}>
          {products.map((item) => {
            const card = item.product;
            const why = item.reasons
              .map((r) =>
                r === 'style' ? t('ws.details.similar_style') : t('ws.details.similar_material'),
              )
              .join(', ');
            return (
              <Pressable
                key={card.id}
                testID={`ws-details-similar-${card.id}`}
                accessibilityRole="link"
                accessibilityLabel={`${t('ws.details.similar_label')}: ${card.name}, ${t(
                  'ws.details.similar_by',
                  { brand: card.brand },
                )}`}
                accessibilityHint={t('ws.details.similar_open', { name: card.name })}
                disabled={!onOpen}
                onPress={() => onOpen?.(card.id)}
                style={s.product}
              >
                {card.cover ? (
                  <Image
                    source={{ uri: card.cover.image.url }}
                    accessibilityLabel={card.cover.image.alt}
                    style={s.photo}
                  />
                ) : (
                  <View style={[s.photo, s.photoEmpty]} />
                )}
                <View style={s.flex}>
                  <View style={[s.mark, s.existing, s.selfStart]}>
                    <WsText variant="caption">{t('ws.details.similar_label')}</WsText>
                  </View>
                  <WsText variant="small" numberOfLines={2}>
                    {card.name}
                  </WsText>
                  <WsText variant="caption" tone="secondary" numberOfLines={1}>
                    {t('ws.details.similar_by', { brand: card.brand })}
                  </WsText>
                  {why ? (
                    <WsText variant="caption" tone="secondary">
                      {why}
                    </WsText>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </View>
      </WsSection>
    </View>
  );
}

/** Lines with their "Existing" or "Proposed" mark; "Nothing listed" when there are none. */
/**
 * Report lines with their Existing or Proposed mark. `samples` (the materials list only): a line
 * whose material matches a card shows the card's shared sample picture, labelled "Illustrative
 * sample, made with AI" (T2 materials, D-T2-06).
 */
function Lines({
  lines,
  testID,
  samples = false,
}: {
  lines: readonly DesignReportLine[];
  testID: string;
  samples?: boolean;
}) {
  if (lines.length === 0)
    return (
      <WsText variant="small" tone="secondary">
        {t('ws.details.none')}
      </WsText>
    );
  return (
    <View style={s.gap}>
      {lines.map((line, i) => {
        const sample = samples ? materialSampleFor(line.text) : null;
        return (
          <View key={`${i}-${line.text}`} style={s.line} testID={testID}>
            <View style={[s.mark, line.status === 'proposed' ? s.proposed : s.existing]}>
              <WsText variant="caption">
                {line.status === 'proposed' ? t('ws.details.proposed') : t('ws.details.existing')}
              </WsText>
            </View>
            <View style={s.flex}>
              <WsText variant="small">{line.text}</WsText>
              {sample ? (
                <View style={s.sample}>
                  <MaterialSample match={sample} testID="ws-details-material-sample" />
                </View>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const cap = (x: string) => (x ? x[0]!.toUpperCase() + x.slice(1) : x);

const s = StyleSheet.create({
  body: { gap: space[16], paddingBottom: space[16] },
  gap: { gap: space[8] },
  flex: { flex: 1 },
  colour: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  swatch: {
    width: space[32],
    height: space[32],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  sample: { marginTop: space[8] },
  mark: { paddingHorizontal: space[8], paddingVertical: space[2], borderRadius: radius.ctl },
  proposed: { backgroundColor: c.selectedBg },
  existing: { borderWidth: size.hairline, borderColor: c.borderSubtle },
  similar: { paddingBottom: space[16] },
  product: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space[12],
    minHeight: size.target,
    padding: space[8],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
    backgroundColor: c.surfaceCard,
  },
  photo: { width: space[64], height: space[64], borderRadius: radius.img },
  photoEmpty: { backgroundColor: c.bgSunken },
  selfStart: { alignSelf: 'flex-start' },
});
